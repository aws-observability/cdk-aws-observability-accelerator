"""Shared fixtures: an in-process fixture model server and an in-memory span exporter."""

from __future__ import annotations

import os
import socket
import sys
import threading
import time
from pathlib import Path

import pytest

AGENT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AGENT_DIR))


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


PORT = _free_port()
os.environ.update(
    MODEL_MODE="fixture",
    MODEL_GATEWAY_URL=f"http://127.0.0.1:{PORT}",
    TELEMETRY_DESTINATION="none",
    OTEL_SERVICE_NAME="eks-sample-agent-test",
    DEPLOYMENT_ENVIRONMENT="test",
    POD_NAME="test-pod",
)
os.environ.pop("CAPTURE_CONTENT", None)

from opentelemetry.sdk.trace.export import SimpleSpanProcessor  # noqa: E402
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter  # noqa: E402

import telemetry  # noqa: E402

EXPORTER = InMemorySpanExporter()
telemetry.configure(exporter=EXPORTER, processor_factory=SimpleSpanProcessor)

# Requests the fixture model received, so tests can inspect propagated headers.
RECEIVED_HEADERS: list[dict[str, str]] = []


@pytest.fixture(scope="session", autouse=True)
def fixture_model_server():
    import uvicorn
    from starlette.middleware.base import BaseHTTPMiddleware

    import fixture_model

    async def record(request, call_next):
        RECEIVED_HEADERS.append({k.lower(): v for k, v in request.headers.items()})
        return await call_next(request)

    fixture_model.app.add_middleware(BaseHTTPMiddleware, dispatch=record)
    server = uvicorn.Server(uvicorn.Config(fixture_model.app, host="127.0.0.1", port=PORT, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.time() + 10
    while not server.started:
        if time.time() > deadline:
            raise RuntimeError("fixture model server did not start")
        time.sleep(0.05)
    yield
    server.should_exit = True
    thread.join(timeout=5)


@pytest.fixture()
def spans():
    EXPORTER.clear()
    RECEIVED_HEADERS.clear()
    yield EXPORTER
    EXPORTER.clear()


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient

    import app

    return TestClient(app.app)
