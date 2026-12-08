from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.modules.catalog import service as catalog_service
from tests.conftest import register_and_activate_standalone

PNG_1PX = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _register(client: TestClient, email: str, phone: str, company: str = "Acme Diner") -> dict:
    return register_and_activate_standalone(
        client,
        {
            "company_name": company, "legal_name": f"{company} Ltd", "email": email, "phone": phone,
            "password": "StrongPass!123", "first_name": "Ada", "last_name": "Lovelace",
            "country": "IN", "currency": "INR", "timezone": "Asia/Kolkata",
        },
    )


def _headers(owner: dict) -> dict:
    return {"Authorization": f"Bearer {owner['access_token']}"}


def _product(client: TestClient, headers: dict, value: str = "PT-1") -> dict:
    response = client.post(
        "/api/products",
        json={"name": "Paneer Tikka", "identifier_value": value, "cost_price": 100, "selling_price": 240, "tax_rate_percent": 5},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


@pytest.fixture()
def stored(monkeypatch: pytest.MonkeyPatch) -> dict[str, bytes]:
    """Stands in for blob storage so tests don't write into backend/uploads."""
    files: dict[str, bytes] = {}

    def fake_upload(pathname: str, content: bytes, content_type: str, **_: object) -> str:
        files[pathname] = content
        return f"https://blob.test/{pathname}"

    monkeypatch.setattr(catalog_service, "upload_file", fake_upload)
    return files


def _upload(client: TestClient, headers: dict, product_id: str, content: bytes = PNG_1PX, content_type: str = "image/png"):
    return client.post(
        f"/api/products/{product_id}/image",
        files={"file": ("photo.png", content, content_type)},
        headers=headers,
    )


def test_upload_sets_image_url_and_appears_in_product_lists(client: TestClient, stored: dict[str, bytes]) -> None:
    owner = _register(client, "owner@diner.test", "+919800000001")
    headers = _headers(owner)
    product = _product(client, headers)
    assert product["image_url"] is None

    response = _upload(client, headers, product["id"])
    assert response.status_code == 200, response.text
    image_url = response.json()["data"]["image_url"]
    assert image_url.startswith(f"https://blob.test/products/{owner['tenant']['id']}/{product['id']}.png?v=")
    assert stored[f"products/{owner['tenant']['id']}/{product['id']}.png"] == PNG_1PX

    listed = client.get("/api/products", params={"page": 1, "page_size": 20}, headers=headers).json()["data"]["items"]
    assert listed[0]["image_url"] == image_url


def test_replacing_and_removing_a_photo(client: TestClient, stored: dict[str, bytes]) -> None:
    owner = _register(client, "owner@diner.test", "+919800000001")
    headers = _headers(owner)
    product = _product(client, headers)
    _upload(client, headers, product["id"])
    replaced = _upload(client, headers, product["id"], content=b"\xff\xd8\xff" + b"0" * 100, content_type="image/jpeg")
    assert replaced.status_code == 200
    assert ".jpg?v=" in replaced.json()["data"]["image_url"]

    removed = client.delete(f"/api/products/{product['id']}/image", headers=headers)
    assert removed.status_code == 200
    assert removed.json()["data"]["image_url"] is None


BAD_FILES = {
    "svg": (b"<svg onload='alert(1)'/>", "image/svg+xml", "Unsupported image type"),
    "gif": (b"GIF89a", "image/gif", "Unsupported image type"),
    "empty": (b"", "image/png", "empty"),
    "too-large": (None, "image/png", "smaller than 2MB"),  # built in the test: 2MB + 1 byte
}


@pytest.mark.parametrize("case", list(BAD_FILES))
def test_rejects_unsafe_or_oversized_files(client: TestClient, stored: dict[str, bytes], case: str) -> None:
    content, content_type, message = BAD_FILES[case]
    if content is None:
        content = b"0" * (2 * 1024 * 1024 + 1)
    owner = _register(client, "owner@diner.test", "+919800000001")
    headers = _headers(owner)
    product = _product(client, headers)
    response = _upload(client, headers, product["id"], content=content, content_type=content_type)
    assert response.status_code == 400
    assert message in response.json()["detail"]
    assert stored == {}


def test_cannot_touch_another_tenants_product(client: TestClient, stored: dict[str, bytes]) -> None:
    owner_a = _register(client, "a@diner.test", "+919800000001", "Diner A")
    owner_b = _register(client, "b@diner.test", "+919800000002", "Diner B")
    product = _product(client, _headers(owner_a))
    assert _upload(client, _headers(owner_b), product["id"]).status_code == 404
    assert client.delete(f"/api/products/{product['id']}/image", headers=_headers(owner_b)).status_code == 404
    assert stored == {}


def test_requires_authentication(client: TestClient) -> None:
    response = client.post("/api/products/whatever/image", files={"file": ("p.png", PNG_1PX, "image/png")})
    assert response.status_code == 401


def test_storage_limit_is_enforced_and_usage_counts_photos(
    client: TestClient, stored: dict[str, bytes], monkeypatch: pytest.MonkeyPatch
) -> None:
    owner = _register(client, "owner@diner.test", "+919800000001")
    headers = _headers(owner)
    product = _product(client, headers)
    _upload(client, headers, product["id"], content=b"0" * 300_000)

    # The plan/usage page now counts photo bytes in storage (300 KB ≈ 0.29 MB).
    usage = client.get("/api/billing/usage", headers=headers)
    assert usage.status_code == 200, usage.text
    assert usage.json()["data"]["usage"]["storage"]["used"] >= 0.28

    # A tiny limit: the next photo would exceed it, so it's refused with the plan-limit status.
    real = catalog_service.get_effective_limits
    monkeypatch.setattr(
        catalog_service, "get_effective_limits", lambda db, tenant_id: {**real(db, tenant_id), "max_storage_mb": 0.5}
    )
    other = _product(client, headers, value="PT-2")
    refused = _upload(client, headers, other["id"], content=b"0" * 300_000)
    assert refused.status_code == 402
    assert "storage limit" in refused.json()["message"]
    # Replacing the existing photo with one the same size only swaps bytes, so it's allowed.
    assert _upload(client, headers, product["id"], content=b"1" * 300_000).status_code == 200
