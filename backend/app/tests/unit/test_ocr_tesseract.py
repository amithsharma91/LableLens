"""Local Tesseract provider tests (offline executable double).

No test needs a real image, Tesseract binary, OCR service, or network.
The subprocess boundary is replaced with a deterministic process double;
the temporary-file and concurrency behavior remains the real code.
"""

import asyncio
from pathlib import Path

import pytest

from app.services.ocr_provider import OCRDocument, ProviderFailure
from app.services.ocr_tesseract import TESSERACT_LANGUAGE, TesseractProvider

IMAGE_BYTES = b"\x89PNG\r\n\x1a\nSENSITIVE-IMAGE-BYTES"


class FakeProcess:
    def __init__(self, *, stdout=b"", stderr=b"", returncode=0):
        self._stdout = stdout
        self._stderr = stderr
        self.returncode = returncode
        self.killed = False

    async def communicate(self):
        return self._stdout, self._stderr

    async def wait(self):
        return self.returncode

    def kill(self):
        self.killed = True
        self.returncode = -9


class HangingProcess(FakeProcess):
    def __init__(self):
        super().__init__(returncode=None)

    async def communicate(self):
        await asyncio.sleep(3600)

    async def wait(self):
        if self.returncode is None:  # pragma: no cover - kill sets it
            await asyncio.sleep(3600)
        return self.returncode


def _run(provider, **document_kwargs):
    kwargs = {"document_id": "doc-1", "content": IMAGE_BYTES}
    kwargs.update(document_kwargs)
    return asyncio.run(provider.extract(OCRDocument(**kwargs)))


def _mock_exec(monkeypatch, process=None, *, error=None, seen=None):
    async def fake_exec(*args, **kwargs):
        if seen is not None:
            path = Path(args[1])
            seen.append({
                "args": args,
                "kwargs": kwargs,
                "path_existed": path.is_file(),
                "content": path.read_bytes() if path.is_file() else b"",
            })
        if error is not None:
            raise error
        return process

    monkeypatch.setattr(
        "app.services.ocr_tesseract.asyncio.create_subprocess_exec",
        fake_exec,
    )


def test_invokes_tesseract_with_english_only_and_returns_text(
    monkeypatch, tmp_path,
):
    seen = []
    _mock_exec(
        monkeypatch,
        FakeProcess(stdout=b"Water, citric acid (E330)\n"),
        seen=seen,
    )
    provider = TesseractProvider(temp_dir=str(tmp_path))

    result = _run(provider)

    assert result.provider == "tesseract"
    assert result.raw_text == "Water, citric acid (E330)\n"
    assert result.ocr_confidence is None
    assert result.page_metadata["language"] == "eng"
    assert result.source_reference == {"tesseract": True, "language": "eng"}
    assert len(seen) == 1
    call = seen[0]
    args = call["args"]
    kwargs = call["kwargs"]
    assert args == ("tesseract", args[1], "stdout", "-l", "eng")
    assert Path(args[1]).parent == tmp_path
    assert call["path_existed"] is True
    assert call["content"] == IMAGE_BYTES
    assert TESSERACT_LANGUAGE == "eng"
    assert "osd" not in args
    assert kwargs["stderr"] == asyncio.subprocess.PIPE
    assert kwargs["env"]["OMP_THREAD_LIMIT"] == "1"
    assert list(tmp_path.iterdir()) == []


def test_nothing_is_logged_when_the_provider_succeeds(
    monkeypatch, tmp_path, caplog,
):
    _mock_exec(monkeypatch, FakeProcess(stdout=b"water"))
    provider = TesseractProvider(temp_dir=str(tmp_path))

    _run(provider)

    assert "SENSITIVE" not in caplog.text
    assert "Water" not in caplog.text


def test_missing_executable_is_a_safe_provider_failure(
    monkeypatch, tmp_path,
):
    _mock_exec(monkeypatch, error=FileNotFoundError("tesseract"))
    provider = TesseractProvider(temp_dir=str(tmp_path))

    with pytest.raises(ProviderFailure) as caught:
        _run(provider)

    message = str(caught.value)
    assert "not found" in message
    assert "OCR_TESSERACT_BINARY" in message
    assert "SENSITIVE" not in message
    assert list(tmp_path.iterdir()) == []


def test_non_zero_exit_is_a_provider_failure_and_cleans_up(
    monkeypatch, tmp_path,
):
    _mock_exec(
        monkeypatch,
        FakeProcess(
            stderr=b"Error opening data file",
            returncode=2,
        ),
    )
    provider = TesseractProvider(temp_dir=str(tmp_path))

    with pytest.raises(ProviderFailure) as caught:
        _run(provider)

    message = str(caught.value)
    assert "exit code 2" in message
    assert "Error opening data file" in message
    assert "SENSITIVE" not in message
    assert list(tmp_path.iterdir()) == []


def test_empty_output_is_not_reported_as_success(monkeypatch, tmp_path):
    _mock_exec(monkeypatch, FakeProcess(stdout=b" \n\t\n"))
    provider = TesseractProvider(temp_dir=str(tmp_path))

    with pytest.raises(ProviderFailure) as caught:
        _run(provider)

    assert "no text" in str(caught.value)
    assert list(tmp_path.iterdir()) == []


def test_timeout_kills_the_process_and_cleans_up(monkeypatch, tmp_path):
    process = HangingProcess()
    _mock_exec(monkeypatch, process)
    provider = TesseractProvider(
        temp_dir=str(tmp_path), timeout_seconds=0.01)

    with pytest.raises(ProviderFailure, match="timed out"):
        _run(provider)

    assert process.killed is True
    assert list(tmp_path.iterdir()) == []


def test_cancellation_kills_the_process_and_cleans_up(monkeypatch, tmp_path):
    process = HangingProcess()
    _mock_exec(monkeypatch, process)
    provider = TesseractProvider(temp_dir=str(tmp_path))

    async def cancel_mid_run():
        task = asyncio.create_task(provider.extract(OCRDocument(
            document_id="doc-1", content=IMAGE_BYTES)))
        await asyncio.sleep(0.02)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(cancel_mid_run())

    assert process.killed is True
    assert list(tmp_path.iterdir()) == []


def test_a_locator_is_not_fetched(monkeypatch, tmp_path):
    seen = []
    _mock_exec(monkeypatch, FakeProcess(stdout=b"water"), seen=seen)
    provider = TesseractProvider(temp_dir=str(tmp_path))

    with pytest.raises(ProviderFailure, match="uploaded image bytes"):
        _run(
            provider,
            content=None,
            locator="https://example.com/label.png",
        )
    assert seen == []


def test_empty_content_is_refused(monkeypatch, tmp_path):
    seen = []
    _mock_exec(monkeypatch, FakeProcess(stdout=b"water"), seen=seen)
    provider = TesseractProvider(temp_dir=str(tmp_path))

    with pytest.raises(ProviderFailure, match="empty image"):
        _run(provider, content=b"")
    assert seen == []


def test_default_concurrency_is_one(monkeypatch, tmp_path):
    active = 0
    maximum = 0

    async def fake_exec(*args, **kwargs):
        nonlocal active, maximum
        active += 1
        maximum = max(maximum, active)
        try:
            await asyncio.sleep(0.02)
            return FakeProcess(stdout=b"water")
        finally:
            active -= 1

    monkeypatch.setattr(
        "app.services.ocr_tesseract.asyncio.create_subprocess_exec",
        fake_exec,
    )
    provider = TesseractProvider(temp_dir=str(tmp_path))
    assert provider.max_concurrency == 1

    async def both():
        return await asyncio.gather(
            provider.extract(OCRDocument(
                document_id="doc-1", content=IMAGE_BYTES)),
            provider.extract(OCRDocument(
                document_id="doc-2", content=IMAGE_BYTES)),
        )

    results = asyncio.run(both())
    assert [result.document_id for result in results] == ["doc-1", "doc-2"]
    assert maximum == 1
    assert list(tmp_path.iterdir()) == []
