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
