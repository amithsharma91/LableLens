"""Body-size guard for the FastAPI application.

Starlette reads and parses the whole request body before pydantic validates
field lengths, so a declared `max_length=20000` on `raw_text` does not
protect a small instance from a single multi-gigabyte body. This
middleware rejects oversized requests with HTTP 413 before the body is
fully consumed, for both Content-Length and chunked (no Content-Length)
transfers.

The default cap is intentionally generous (1 MiB): it is well above the
largest legitimate text request (a 20 000-character `raw_text` plus JSON
overhead is ~30 KiB) and well below the instance's memory. The OCR image
upload route has a larger, path-specific cap because a 5 MiB image is
base64-encoded inside JSON. It is not a per-user budget; see
`services/rate_limit.py` for that.
"""

from __future__ import annotations

import logging
from typing import Mapping, Optional

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp

DEFAULT_MAX_BODY_BYTES = 1 * 1024 * 1024  # 1 MiB
OCR_UPLOAD_PATH = "/api/v1/ocr/runs/upload"
OCR_UPLOAD_MAX_BODY_BYTES = 8 * 1024 * 1024  # 8 MiB

log = logging.getLogger("labellens.body_size")


class BodySizeLimitMiddleware(BaseHTTPMiddleware):
    def __init__(
        self,
        app: ASGIApp,
        max_bytes: int = DEFAULT_MAX_BODY_BYTES,
        path_max_bytes: Optional[Mapping[str, int]] = None,
    ):
        super().__init__(app)
        self.max_bytes = max_bytes
        self.path_max_bytes = dict(path_max_bytes or {})

    def _limit_for(self, request: Request) -> int:
        return self.path_max_bytes.get(request.url.path, self.max_bytes)

    async def dispatch(self, request: Request, call_next):
        max_bytes = self._limit_for(request)
        # Fast path: Content-Length present and over the cap.
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                declared = int(content_length)
            except ValueError:
                declared = -1
            if declared > max_bytes:
                return JSONResponse(
                    {"error": {"code": "REQUEST_TOO_LARGE",
                               "message": "Request body exceeds the maximum "
                                          "allowed size.",
                               "details": None},
                     "meta": {"request_id": None}},
                    status_code=413,
                )

        # Streaming path: chunked transfer (no Content-Length) or a
        # lying/absent Content-Length. Accumulate up to the cap, then
        # reject. We buffer the body and re-inject it so downstream
        # handlers still see a normal request.
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > max_bytes:
                return JSONResponse(
                    {"error": {"code": "REQUEST_TOO_LARGE",
                               "message": "Request body exceeds the maximum "
                                          "allowed size.",
                               "details": None},
                     "meta": {"request_id": None}},
                    status_code=413,
                )
            body.extend(chunk)

        # Re-inject the (bounded) body so downstream handlers see it.
        # Starlette caches the body on `request._body` once consumed; set
        # it directly so `request.body()` / `request.json()` return the
        # buffered bytes instead of "Stream consumed".
        request._body = bytes(body)
        request._stream_consumed = True
        return await call_next(request)
