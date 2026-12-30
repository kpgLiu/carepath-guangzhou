from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_openapi_namespaces_and_error_contract():
    settings = Settings(_env_file=None, environment="test", database_url=None)
    with TestClient(create_app(settings)) as client:
        for prefix in ("/api/v1", "/api/admin/v1"):
            health = client.get(f"{prefix}/health")
            assert health.status_code == 200 and health.json() == {"status": "ok"}
            schema = client.get(f"{prefix}/openapi.json")
            paths = schema.json()["paths"]
            assert all(path.startswith(prefix + "/") for path in paths)
            assert f"{prefix}/auth/login" in paths
            assert paths[f"{prefix}/auth/login"]["post"]["responses"]["422"]["content"][
                "application/json"
            ]["schema"]["$ref"].endswith("/ErrorResponse")
            unavailable = client.get(f"{prefix}/ready")
            assert unavailable.status_code == 503
            assert unavailable.json()["error"]["request_id"] == unavailable.headers["x-request-id"]
            assert unavailable.headers["cache-control"] == "private, no-store"


def test_production_does_not_expose_development_contracts():
    settings = Settings(_env_file=None, environment="production")
    with TestClient(create_app(settings)) as client:
        for path in ("/openapi.json", "/docs", "/admin/docs", "/api/admin/v1/openapi.json"):
            assert client.get(path).status_code == 404
