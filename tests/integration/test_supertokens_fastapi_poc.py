"""Isolated SuperTokens/FastAPI wiring smoke test.

This test verifies SDK initialization and middleware mounting only. It does not
connect to a SuperTokens Core instance, modify the production app, or replace
MAVIKA's existing authentication flow.
"""

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from supertokens_python import InputAppInfo, SupertokensConfig, init
from supertokens_python.framework.fastapi import get_middleware
from supertokens_python.recipe import session
from supertokens_python.supertokens import Supertokens


def test_supertokens_middleware_mounts_on_isolated_fastapi_app(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SUPERTOKENS_ENV", "testing")
    Supertokens.reset()
    try:
        init(
            app_info=InputAppInfo(
                app_name="MAVIKA SuperTokens POC",
                api_domain="http://localhost:8000",
                website_domain="http://localhost:8081",
                api_base_path="/auth",
                website_base_path="/auth",
            ),
            supertokens_config=SupertokensConfig(
                connection_uri="http://127.0.0.1:3567",
            ),
            framework="fastapi",
            recipe_list=[session.init()],
            mode="asgi",
            telemetry=False,
        )

        supertokens_instance = Supertokens.get_instance()

        async def pass_through_middleware(*args: object, **kwargs: object) -> None:
            return None

        monkeypatch.setattr(
            supertokens_instance,
            "middleware",
            pass_through_middleware,
        )

        app = FastAPI()
        app.add_middleware(get_middleware())

        @app.get("/health")
        async def health() -> dict[str, str]:
            return {"status": "ok"}

        with TestClient(app) as client:
            response = client.get("/health")

        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
    finally:
        Supertokens.reset()
