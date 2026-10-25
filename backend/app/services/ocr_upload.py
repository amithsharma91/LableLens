"""Image validation for the OCR review workflow.

The browser sends a label image as base64 inside a JSON body. This
module decides whether those bytes are an image this application is
willing to hand to a provider.

Three rules, and they are the whole point of the module:

* **The BYTES decide the type, not the caller.** A declared
  ``content_type`` is only a claim; the file signature is the truth. A
  file that claims to be a PNG but is not is rejected, not forwarded.
* **The size is bounded.** A decoded image may not exceed
  ``MAX_IMAGE_BYTES``. The request body is separately capped (8 MiB on
  the upload route) by the body-size middleware, so the base64 text is
  bounded too.
* **Nothing is logged and nothing is persisted.** The bytes exist in
  memory for the duration of one provider call. They never reach a
  database row, a log line, or an error message.

The errors carry a reason a user can act on, and never the bytes.
"""

from __future__ import annotations

import base64
import binascii
from typing import Optional, Tuple

from app.services import errors as _errors

__all__ = [
    "ALLOWED_IMAGE_TYPES",
    "MAX_BASE64_CHARS",
    "MAX_IMAGE_BYTES",
    "UploadRejected",
    "UploadTooLarge",
    "decode_upload",
    "detect_image_type",
]

# The largest decoded image this application forwards.
MAX_IMAGE_BYTES = 5 * 1024 * 1024

# The transport bound on the base64 TEXT. Exactly 5 MiB decodes to
# 6,990,508 base64 characters; the extra headroom covers CRLF line
# wrapping without turning a legitimate 5 MiB image into a field-length
# error. The decoded size remains authoritative below. The upload route
# separately caps the request body at 8 MiB.
MAX_BASE64_CHARS = 7340100

# The image formats this application accepts.
ALLOWED_IMAGE_TYPES = ("image/png", "image/jpeg", "image/webp")

# File signatures. A signature is checked against the first bytes of
# the file, so it cannot be spoofed by a longer header.
_SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
)


class UploadRejected(_errors.ServiceError):
    """The upload is not an acceptable image."""


class UploadTooLarge(_errors.ServiceError):
    """The decoded image is larger than the accepted maximum."""


def detect_image_type(data: bytes) -> Optional[str]:
    """The image type implied by the bytes, or None if it is not an image.

    This is the authority: a declared content type is never trusted.
    """
    if not data:
        return None
    for signature, mime in _SIGNATURES:
        if data.startswith(signature):
            return mime
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def decode_upload(
    content_base64: str,
    declared_type: str,
) -> Tuple[bytes, str]:
    """Decode and validate an uploaded image.

    Returns the bytes and the type the BYTES imply. Raises
    `UploadTooLarge` when the image is over the limit and
    `UploadRejected` when it is not an accepted image.
    """
    compact = "".join((content_base64 or "").split())
    if not compact:
        raise UploadRejected("the image is empty")
    if len(compact) > MAX_BASE64_CHARS:
        # Rejected before decoding: an oversized payload must never be
        # expanded into memory.
        raise UploadTooLarge(
            "the image is larger than the %d byte limit"
            % MAX_IMAGE_BYTES)
    try:
        data = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError):
        raise UploadRejected("the image is not valid base64")
    if not data:
        raise UploadRejected("the image is empty")
    if len(data) > MAX_IMAGE_BYTES:
        raise UploadTooLarge(
            "the image is larger than the %d byte limit"
            % MAX_IMAGE_BYTES)
    actual = detect_image_type(data)
    if actual is None:
        raise UploadRejected(
            "the file is not a supported image (%s)"
            % ", ".join(ALLOWED_IMAGE_TYPES))
    declared = (declared_type or "").split(";")[0].strip().lower()
    if declared and declared != actual:
        # The bytes disagree with the claim. The bytes are right.
        raise UploadRejected(
            "the file is %s, not %s" % (actual, declared))
    return data, actual
