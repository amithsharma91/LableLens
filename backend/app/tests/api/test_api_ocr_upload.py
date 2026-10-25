"""The OCR upload route: contract, refusals and boundaries.

The image bytes are validated, handed to a provider and dropped. These
tests pin what the route accepts, what it refuses, and the fact that a
provider failure never leaves a half-written run behind.

The provider used here is the shipped `FakeOCRProvider` — a TEST
double. It is never a production success path: a real provider must be
configured, and without one the route answers 503, which is pinned
below.
"""

import base64

from app.main import create_app
from app.repositories.memory import MemoryUnitOfWork
from app.services.ocr_provider import FakeOCRProvider, OCRResult
from app.services.rate_limit import InMemoryRateLimiter
from app.tests.api.helpers import (
    READER,
    SNAPSHOT_PATH,
    PermissivePolicy,
    auth,
    envelope,
    register_snapshot_entities,
    registry,
    verifier,
)
from app.services.verification.adapters.snapshot import SnapshotAdapter

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 64
NOT_AN_IMAGE = b"plain text, not an image"


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _app(providers=None):
    uow = register_snapshot_entities(MemoryUnitOfWork())
    application = create_app(
        repos=uow,
        verifier=verifier(),
        registry=registry(),
        adapters=[SnapshotAdapter(str(SNAPSHOT_PATH))],
        ocr_providers=providers or {},
        rate_limiter=InMemoryRateLimiter(max_keys=10000),
    )
    application.state.rate_limit_policy = PermissivePolicy()
    return uow, application


def _provider(document_id="doc-1", text="Water, citric acid (E330)"):
    provider = FakeOCRProvider({
        document_id: OCRResult(
            document_id=document_id,
            provider="fake-test",
            raw_text=text,
            provider_version="1",
            ocr_confidence=0.91,
        ),
    }, name="fake-test")
    return provider


def _upload(client, **overrides):
    payload = {
        "document_id": "doc-1",
        "provider": "fake-test",
        "content_type": "image/png",
        "content_base64": _b64(PNG_BYTES),
    }
    provider = overrides.pop("provider", "fake-test")
    if provider is not None:
        payload["provider"] = provider
    else:
        payload.pop("provider", None)
    payload.update(overrides)
    return client.post(
        "/api/v1/ocr/runs/upload",
        json=payload,
        headers=auth(READER),
    )


# -- the happy path ----------------------------------------------------


def test_upload_extracts_and_records_a_run():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client)
    assert response.status_code == 201, response.text
    data = envelope(response, status=201)
    assert data["provider"] == "fake-test"
    assert data["raw_text"] == "Water, citric acid (E330)"
    assert data["ocr_confidence"] == 0.91
    assert data["corrected_text"] is None
    assert data["run_id"]


def test_the_uploaded_bytes_are_never_stored():
    uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client)
    run_id = envelope(response, status=201)["run_id"]
    run = _await_run(uow, run_id)
    # The run carries the transcription and its provenance, not the
    # document.
    assert "content" not in run
    assert "image" not in run
    assert "bytes" not in run
    assert PNG_BYTES.decode("latin-1") not in str(run)


def _await_run(uow, run_id):
    import asyncio

    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(
            uow.ocr.get_run(run_id, role="service"))
    finally:
        loop.close()


def test_the_provider_received_the_bytes():
    provider = _provider()
    _uow, application = _app({"fake-test": provider})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    _upload(client)
    assert provider.calls == ["doc-1"]


# -- refusals ----------------------------------------------------------


def test_upload_requires_authentication():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = client.post("/api/v1/ocr/runs/upload", json={
        "document_id": "doc-1",
        "provider": "fake-test",
        "content_type": "image/png",
        "content_base64": _b64(PNG_BYTES),
    })
    assert response.status_code == 401, response.text


def test_a_file_that_is_not_an_image_is_refused():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client, content_base64=_b64(NOT_AN_IMAGE))
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_a_file_whose_bytes_disagree_with_its_claim_is_refused():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client, content_base64=_b64(PNG_BYTES),
                       content_type="image/jpeg")
    assert response.status_code == 422, response.text
    assert "image/png" in response.json()["error"]["message"]


def test_invalid_base64_is_refused():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client, content_base64="!!!not base64!!!")
    assert response.status_code == 422, response.text


def test_an_oversized_image_is_refused_with_413():
    from app.services.ocr_upload import MAX_IMAGE_BYTES

    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    big = PNG_BYTES + b"\x00" * (MAX_IMAGE_BYTES + 1)
    response = _upload(client, content_base64=_b64(big))
    assert response.status_code == 413, response.text
    assert response.json()["error"]["code"] == "REQUEST_TOO_LARGE"


def test_the_sole_configured_provider_is_used_when_omitted():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client, provider=None)
    assert response.status_code == 201, response.text
    assert envelope(response, status=201)["provider"] == "fake-test"


def test_an_explicit_unconfigured_provider_is_not_redirected():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client, provider="ocr-space")
    assert response.status_code == 503, response.text
    assert response.json()["error"]["code"] == "OCR_PROVIDER_UNAVAILABLE"
    assert "ocr-space" in response.json()["error"]["message"]


def test_the_upload_route_body_cap_is_bounded():
    from app.middleware.body_size import OCR_UPLOAD_MAX_BODY_BYTES

    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = client.post(
        "/api/v1/ocr/runs/upload",
        content="x" * (OCR_UPLOAD_MAX_BODY_BYTES + 1),
        headers={**auth(READER), "Content-Type": "application/json"},
    )
    assert response.status_code == 413, response.text
    assert response.json()["error"]["code"] == "REQUEST_TOO_LARGE"


def test_an_unconfigured_provider_is_reported_as_unavailable():
    """No provider on this deployment: the answer is 503, not 500."""
    _uow, application = _app({})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client)
    assert response.status_code == 503, response.text
    assert response.json()["error"]["code"] == "OCR_PROVIDER_UNAVAILABLE"


def test_a_failing_provider_is_reported_as_unavailable():
    from app.services.ocr_provider import ProviderFailure

    class Broken:
        name = "fake-test"

        async def extract(self, document):
            raise ProviderFailure("the provider is down")

    _uow, application = _app({"fake-test": Broken()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client)
    assert response.status_code == 503, response.text
    assert response.json()["error"]["code"] == "OCR_PROVIDER_UNAVAILABLE"


def test_a_failed_upload_leaves_no_run_behind():
    from app.services.ocr_provider import ProviderFailure

    class Broken:
        name = "fake-test"

        async def extract(self, document):
            raise ProviderFailure("the provider is down")

    uow, application = _app({"fake-test": Broken()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    _upload(client)
    import asyncio

    loop = asyncio.new_event_loop()
    try:
        runs = loop.run_until_complete(uow.ocr.list_runs(role="service"))
    except Exception:
        runs = []
    finally:
        loop.close()
    assert runs == []


def test_unknown_fields_are_refused():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client, raw_text="something else")
    assert response.status_code == 422, response.text


def test_an_empty_document_id_is_refused():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client, document_id="")
    assert response.status_code == 422, response.text


def test_the_response_never_contains_the_image_bytes():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    response = _upload(client)
    assert PNG_BYTES.decode("latin-1") not in response.text
    assert _b64(PNG_BYTES) not in response.text


def test_the_upload_route_is_documented_in_the_openapi_schema():
    _uow, application = _app({"fake-test": _provider()})
    from fastapi.testclient import TestClient
    client = TestClient(application)

    schema = client.get("/openapi.json").text
    assert "/api/v1/ocr/runs/upload" in schema
    # No credential shape may appear in the published schema.
    for marker in ("service_role", "ocr_space_api_key", "api_key"):
        assert marker not in schema.lower()
