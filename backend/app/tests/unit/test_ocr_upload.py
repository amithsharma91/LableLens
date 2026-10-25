"""Image upload validation (offline, no bytes on disk).

The rules under test: the BYTES decide the type, the size is bounded,
and nothing about the payload is ever echoed back.
"""

import base64

import pytest

from app.services.errors import ServiceError
from app.services.ocr_upload import (
    ALLOWED_IMAGE_TYPES,
    MAX_BASE64_CHARS,
    MAX_IMAGE_BYTES,
    UploadRejected,
    UploadTooLarge,
    decode_upload,
    detect_image_type,
)

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 32
WEBP_BYTES = b"RIFF" + b"\x00\x00\x00\x00" + b"WEBP" + b"\x00" * 32
NOT_AN_IMAGE = b"this is a text file, not an image at all"


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def test_detects_the_type_from_the_bytes():
    assert detect_image_type(PNG_BYTES) == "image/png"
    assert detect_image_type(JPEG_BYTES) == "image/jpeg"
    assert detect_image_type(WEBP_BYTES) == "image/webp"
    assert detect_image_type(NOT_AN_IMAGE) is None
    assert detect_image_type(b"") is None


def test_decodes_an_accepted_image():
    data, detected = decode_upload(_b64(PNG_BYTES), "image/png")
    assert data == PNG_BYTES
    assert detected == "image/png"


def test_accepts_a_content_type_with_parameters():
    data, detected = decode_upload(
        _b64(PNG_BYTES), "image/png; charset=binary")
    assert detected == "image/png"
    assert data == PNG_BYTES


def test_tolerates_wrapped_base64():
    encoded = _b64(PNG_BYTES)
    wrapped = "\n".join(encoded[i:i + 40] for i in range(0, len(encoded), 40))
    data, detected = decode_upload(wrapped, "image/png")
    assert detected == "image/png"
    assert data == PNG_BYTES


def test_refuses_a_file_whose_bytes_disagree_with_its_claim():
    with pytest.raises(UploadRejected) as caught:
        decode_upload(_b64(PNG_BYTES), "image/jpeg")
    assert "image/png" in str(caught.value)
    assert "image/jpeg" in str(caught.value)


def test_refuses_a_file_that_is_not_an_image():
    with pytest.raises(UploadRejected) as caught:
        decode_upload(_b64(NOT_AN_IMAGE), "image/png")
    assert "not a supported image" in str(caught.value)
    for allowed in ALLOWED_IMAGE_TYPES:
        assert allowed in str(caught.value)


def test_refuses_invalid_base64():
    with pytest.raises(UploadRejected) as caught:
        decode_upload("not base64 at all!!", "image/png")
    assert "base64" in str(caught.value)


def test_refuses_an_empty_payload():
    with pytest.raises(UploadRejected):
        decode_upload("", "image/png")
    with pytest.raises(UploadRejected):
        decode_upload("   ", "image/png")


def test_refuses_an_oversized_payload_before_decoding():
    # The base64 text alone is over the limit: it must be rejected
    # without ever being expanded into memory.
    with pytest.raises(UploadTooLarge) as caught:
        decode_upload("A" * (MAX_BASE64_CHARS + 4), "image/png")
    assert str(MAX_IMAGE_BYTES) in str(caught.value)


def test_refuses_an_oversized_decoded_image():
    big = PNG_BYTES + b"\x00" * (MAX_IMAGE_BYTES + 1)
    with pytest.raises(UploadTooLarge):
        decode_upload(_b64(big), "image/png")


def test_accepts_an_image_exactly_at_the_decoded_limit():
    exact = PNG_BYTES + b"\x00" * (MAX_IMAGE_BYTES - len(PNG_BYTES))
    data, detected = decode_upload(_b64(exact), "image/png")
    assert len(data) == MAX_IMAGE_BYTES
    assert detected == "image/png"


def test_accepts_wrapped_base64_at_the_decoded_limit():
    exact = PNG_BYTES + b"\x00" * (MAX_IMAGE_BYTES - len(PNG_BYTES))
    encoded = _b64(exact)
    wrapped = "\r\n".join(
        encoded[i:i + 40] for i in range(0, len(encoded), 40))
    assert len(wrapped) <= MAX_BASE64_CHARS
    data, detected = decode_upload(wrapped, "image/png")
    assert len(data) == MAX_IMAGE_BYTES
    assert detected == "image/png"


def test_never_echoes_the_payload_in_an_error():
    secret = b"SENSITIVE-IMAGE-BYTES-" * 4
    with pytest.raises(UploadRejected) as caught:
        decode_upload(_b64(secret), "image/png")
    assert "SENSITIVE" not in str(caught.value)


def test_the_errors_are_service_errors():
    # The API maps a ServiceError to a controlled 422/413.
    assert issubclass(UploadRejected, ServiceError)
    assert issubclass(UploadTooLarge, ServiceError)
