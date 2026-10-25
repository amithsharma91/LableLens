"""OCR provider selection from explicit configuration.

The application selects exactly one production OCR adapter. Selection is
explicit and has no fallback path: a configured Tesseract deployment
never silently calls OCR.space, and vice versa.

Accepted ``OCR_PROVIDER`` values are ``tesseract``, ``ocr_space`` (also
``ocr-space``), and ``unavailable``. For compatibility with the earlier
Stage 17 wiring, an unset ``OCR_PROVIDER`` plus a non-empty
``OCR_SPACE_API_KEY`` still selects OCR.space. An explicit
``unavailable`` always means no provider, even when a key is present.
"""

from __future__ import annotations

__all__ = [
    "OCR_PROVIDER_OCR_SPACE",
    "OCR_PROVIDER_TESSERACT",
    "OCR_PROVIDER_UNAVAILABLE",
    "build_configured_ocr_providers",
    "normalize_ocr_provider",
]

OCR_PROVIDER_TESSERACT = "tesseract"
OCR_PROVIDER_OCR_SPACE = "ocr-space"
OCR_PROVIDER_UNAVAILABLE = "unavailable"

_ALIASES = {
    "tesseract": OCR_PROVIDER_TESSERACT,
    "local": OCR_PROVIDER_TESSERACT,
    "ocr_space": OCR_PROVIDER_OCR_SPACE,
    "ocr-space": OCR_PROVIDER_OCR_SPACE,
    "unavailable": OCR_PROVIDER_UNAVAILABLE,
    "none": OCR_PROVIDER_UNAVAILABLE,
}


def normalize_ocr_provider(value: object) -> str:
    """Return a canonical provider value, or an empty string when unset."""
    selected = str(value or "").strip().lower()
    if not selected:
        return ""
    canonical = _ALIASES.get(selected)
    if canonical is None:
        raise RuntimeError(
            "unsupported OCR_PROVIDER %r; expected tesseract, "
            "ocr_space, or unavailable" % selected)
    return canonical


def build_configured_ocr_providers(config) -> dict:
    """Build the provider map named by configuration, without fallback."""
    selected = normalize_ocr_provider(
        getattr(config, "ocr_provider", ""))
    key = (getattr(config, "ocr_space_api_key", "") or "").strip()

    if selected == OCR_PROVIDER_UNAVAILABLE:
        return {}
    if not selected:
        if not key:
            return {}
        # Backwards-compatible Stage 17 behavior: a key alone enables
        # OCR.space. No other provider is considered.
        selected = OCR_PROVIDER_OCR_SPACE

    if selected == OCR_PROVIDER_TESSERACT:
        from app.services.ocr_tesseract import TesseractProvider

        return {
            OCR_PROVIDER_TESSERACT: TesseractProvider(
                getattr(config, "ocr_tesseract_binary", "tesseract"),
                max_concurrency=getattr(
                    config, "ocr_tesseract_max_concurrency", 1),
                timeout_seconds=getattr(
                    config, "ocr_tesseract_timeout_seconds", 30.0),
            )
        }

    if selected == OCR_PROVIDER_OCR_SPACE:
        if not key:
            raise RuntimeError(
                "OCR_PROVIDER=ocr_space requires OCR_SPACE_API_KEY; "
                "refusing to start without the selected provider")
        from app.services.ocr_space import OCRSpaceProvider

        endpoint = (getattr(config, "ocr_space_endpoint", "") or "").strip()
        if endpoint:
            return {
                OCR_PROVIDER_OCR_SPACE: OCRSpaceProvider(
                    key, endpoint=endpoint)
            }
        return {OCR_PROVIDER_OCR_SPACE: OCRSpaceProvider(key)}

    raise RuntimeError(
        "unsupported OCR_PROVIDER %r; expected tesseract, ocr_space, "
        "or unavailable" % selected)
