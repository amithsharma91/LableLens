"""Local Tesseract OCR provider.

Tesseract runs as a bounded local process: the uploaded image is written
to a private temporary file, passed to the executable, and deleted in a
``finally`` block on every path (success, non-zero exit, timeout, and
cancellation). Only the executable path is ever placed in a diagnostic;
image bytes and transcribed text are never logged.

The invocation is deliberately fixed to English:

    tesseract <temporary-image> stdout -l eng

``osd`` is orientation/script detection, not a recognition language, and
is never passed as ``-l``. OCR confidence is left unset because this
adapter does not parse Tesseract's TSV output; downstream confidence
semantics are unchanged. The result contains transcription and
provenance only, never chemistry.
"""

from __future__ import annotations

import asyncio
import logging
import os
import tempfile
from typing import Optional

from app.services.ocr_provider import (
    OCRDocument,
    OCRResult,
    ProviderFailure,
)

__all__ = ["TesseractProvider", "TESSERACT_LANGUAGE"]

TESSERACT_LANGUAGE = "eng"
_MAX_DIAGNOSTIC_CHARS = 240

log = logging.getLogger("labellens.ocr.tesseract")


def _positive_int(value: object, default: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed > 0 else default


def _positive_float(value: object, default: float) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed > 0 else default


def _diagnostic(stderr: bytes) -> str:
    """Return a bounded, single-line process diagnostic.

    Tesseract's stderr can contain its input path. It never contains the
    image bytes, and this message is returned as a provider failure (not
    logged). The newline collapse keeps the API error on one line.
    """
    text = stderr.decode("utf-8", errors="replace")
    compact = " ".join(text.split())
    if not compact:
        return ""
    return compact[:_MAX_DIAGNOSTIC_CHARS]


async def _stop(process) -> None:
    """Terminate a process whose output is no longer being awaited."""
    if process.returncode is not None:
        return
    try:
        process.kill()
    except ProcessLookupError:
        return
    try:
        await asyncio.wait_for(process.wait(), timeout=5.0)
    except (asyncio.TimeoutError, ProcessLookupError):
        pass


class TesseractProvider:
    """Tesseract executable adapter behind the OCR provider protocol."""

    name = "tesseract"

    def __init__(
        self,
        binary: str = "tesseract",
        *,
        max_concurrency: int = 1,
        timeout_seconds: float = 30.0,
        temp_dir: Optional[str] = None,
    ) -> None:
        self._binary = (binary or "").strip() or "tesseract"
        self.max_concurrency = _positive_int(max_concurrency, 1)
        self._timeout_seconds = _positive_float(timeout_seconds, 30.0)
        self._temp_dir = temp_dir
        # One process by default: the staging VM has ~954 MiB RAM and no
        # swap, and Tesseract's working set is image-dependent.
        self._semaphore = asyncio.Semaphore(self.max_concurrency)

    async def extract(self, document: OCRDocument) -> OCRResult:
        """Transcribe the image bytes, or raise :class:`ProviderFailure`.

        Locators are intentionally unsupported: this provider never
        fetches a URL. Uploads have already been validated by
        ``app.services.ocr_upload`` before they reach here.
        """
        if document.content is None:
            raise ProviderFailure(
                "tesseract requires uploaded image bytes; document "
                "locators are not fetched by this provider")
        data = bytes(document.content)
        if not data:
            raise ProviderFailure("tesseract received an empty image")

        async with self._semaphore:
            text = await self._extract_text(data)

        if not text.strip():
            raise ProviderFailure(
                "tesseract found no text in the image; try a clearer, "
                "well-lit label photo")
        return OCRResult(
            document_id=document.document_id,
            provider=self.name,
            raw_text=text,
            page_metadata={"language": TESSERACT_LANGUAGE},
            source_reference={
                "tesseract": True,
                "language": TESSERACT_LANGUAGE,
            },
        )

    async def _extract_text(self, data: bytes) -> str:
        path: Optional[str] = None
        try:
            path = self._write_temp(data)
            return await self._run(path)
        finally:
            if path is not None:
                try:
                    os.unlink(path)
                except FileNotFoundError:
                    pass
                except OSError:
                    # Never include the path or image bytes. Cleanup
                    # failure is reported by category only.
                    log.warning(
                        "temporary OCR file cleanup failed category=%s",
                        "os_error",
                    )

    def _write_temp(self, data: bytes) -> str:
        """Write one private temporary file and return its path."""
        handle = tempfile.NamedTemporaryFile(
            mode="wb",
            prefix="labellens-ocr-",
            suffix=".img",
            dir=self._temp_dir,
            delete=False,
        )
        try:
            with handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            return handle.name
        except Exception:
            try:
                os.unlink(handle.name)
            except OSError:
                pass
            raise

    async def _run(self, path: str) -> str:
        environment = os.environ.copy()
        # Tesseract's OpenMP backend otherwise sizes its thread pool from
        # the host. One thread keeps peak memory predictable regardless of
        # how many provider jobs the configured semaphore allows.
        environment["OMP_THREAD_LIMIT"] = "1"
        command = [
            self._binary,
            path,
            "stdout",
            "-l",
            TESSERACT_LANGUAGE,
        ]
        try:
            process = await asyncio.create_subprocess_exec(
                *command,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=environment,
            )
        except FileNotFoundError:
            raise ProviderFailure(
                "tesseract executable was not found; install the "
                "tesseract-ocr and tesseract-ocr-eng packages and set "
                "OCR_TESSERACT_BINARY if it is not on PATH")
        except OSError as exc:
            raise ProviderFailure(
                "tesseract could not be started (%s)"
                % type(exc).__name__)

        try:
            stdout, stderr = await asyncio.wait_for(
                process.communicate(),
                timeout=self._timeout_seconds,
            )
        except asyncio.TimeoutError:
            await _stop(process)
            raise ProviderFailure(
                "tesseract timed out after %.1f seconds"
                % self._timeout_seconds)
        except asyncio.CancelledError:
            await _stop(process)
            raise

        if process.returncode != 0:
            detail = _diagnostic(stderr)
            message = "tesseract failed (exit code %s)" % process.returncode
            if detail:
                message = "%s: %s" % (message, detail)
            raise ProviderFailure(message)
        return stdout.decode("utf-8", errors="replace")
