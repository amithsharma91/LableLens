"""OCR provider selection tests (explicit, no fallback)."""

import pytest

from app.config import Settings
from app.services.ocr_providers import (
    OCR_PROVIDER_OCR_SPACE,
    OCR_PROVIDER_TESSERACT,
    build_configured_ocr_providers,
    normalize_ocr_provider,
)
from app.services.ocr_space import OCRSpaceProvider
from app.services.ocr_tesseract import TesseractProvider


def _config(**overrides):
    values = {
        "_env_file": None,
        "ocr_provider": "",
        "ocr_space_api_key": "",
        "ocr_space_endpoint": "https://api.ocr.space/parse/image",
        "ocr_tesseract_binary": "tesseract",
        "ocr_tesseract_max_concurrency": 1,
        "ocr_tesseract_timeout_seconds": 30.0,
    }
    values.update(overrides)
    return Settings(**values)


def test_unset_provider_and_no_key_is_unavailable():
    assert build_configured_ocr_providers(_config()) == {}


def test_unset_provider_with_key_preserves_ocr_space_behavior():
    providers = build_configured_ocr_providers(
        _config(ocr_space_api_key="test-key"))
    assert list(providers) == [OCR_PROVIDER_OCR_SPACE]
    assert isinstance(providers[OCR_PROVIDER_OCR_SPACE], OCRSpaceProvider)


def test_explicit_tesseract_builds_only_local_provider():
    providers = build_configured_ocr_providers(_config(
        ocr_provider="tesseract",
        ocr_space_api_key="test-key",
        ocr_tesseract_binary="/usr/bin/tesseract",
        ocr_tesseract_max_concurrency=2,
        ocr_tesseract_timeout_seconds=12.0,
    ))
    assert list(providers) == [OCR_PROVIDER_TESSERACT]
    provider = providers[OCR_PROVIDER_TESSERACT]
    assert isinstance(provider, TesseractProvider)
    assert provider.max_concurrency == 2


def test_explicit_ocr_space_with_key_builds_remote_provider():
    providers = build_configured_ocr_providers(_config(
        ocr_provider="ocr_space",
        ocr_space_api_key="test-key",
    ))
    assert list(providers) == [OCR_PROVIDER_OCR_SPACE]
    assert isinstance(providers[OCR_PROVIDER_OCR_SPACE], OCRSpaceProvider)


def test_explicit_unavailable_wins_even_with_a_key():
    providers = build_configured_ocr_providers(_config(
        ocr_provider="unavailable",
        ocr_space_api_key="test-key",
    ))
    assert providers == {}


def test_explicit_ocr_space_without_key_fails_instead_of_falling_back():
    with pytest.raises(RuntimeError, match="requires OCR_SPACE_API_KEY"):
        build_configured_ocr_providers(_config(ocr_provider="ocr_space"))


def test_unknown_provider_is_rejected():
    with pytest.raises(RuntimeError, match="unsupported OCR_PROVIDER"):
        build_configured_ocr_providers(_config(ocr_provider="magic"))


def test_normalize_accepts_documented_spellings():
    assert normalize_ocr_provider("tesseract") == OCR_PROVIDER_TESSERACT
    assert normalize_ocr_provider("ocr_space") == OCR_PROVIDER_OCR_SPACE
    assert normalize_ocr_provider("ocr-space") == OCR_PROVIDER_OCR_SPACE
    assert normalize_ocr_provider("unavailable") == "unavailable"
    assert normalize_ocr_provider("") == ""


def test_settings_reads_tesseract_environment(monkeypatch):
    monkeypatch.setenv("OCR_PROVIDER", "tesseract")
    monkeypatch.setenv("OCR_TESSERACT_BINARY", "/opt/bin/tesseract")
    monkeypatch.setenv("OCR_TESSERACT_MAX_CONCURRENCY", "1")
    monkeypatch.setenv("OCR_TESSERACT_TIMEOUT_SECONDS", "17.5")

    config = Settings(_env_file=None)

    assert config.ocr_provider == "tesseract"
    assert config.ocr_tesseract_binary == "/opt/bin/tesseract"
    assert config.ocr_tesseract_max_concurrency == 1
    assert config.ocr_tesseract_timeout_seconds == 17.5
