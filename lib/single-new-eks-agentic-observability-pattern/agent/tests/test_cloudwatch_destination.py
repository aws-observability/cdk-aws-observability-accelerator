"""TELEMETRY_DESTINATION=cloudwatch reuses the ADOT provider instead of creating one."""

from __future__ import annotations

import pytest
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider

import telemetry


def test_cloudwatch_requires_the_opentelemetry_instrument_launcher(monkeypatch):
    monkeypatch.setattr(trace, "get_tracer_provider", lambda: trace.ProxyTracerProvider())
    with pytest.raises(RuntimeError, match="opentelemetry-instrument"):
        telemetry._adopt_distro_provider()


def test_cloudwatch_hands_the_distro_provider_to_strands(monkeypatch):
    distro_provider = TracerProvider()
    seen = []
    monkeypatch.setattr(trace, "get_tracer_provider", lambda: distro_provider)
    monkeypatch.setattr("strands.telemetry.StrandsTelemetry", lambda tracer_provider: seen.append(tracer_provider))
    assert telemetry._adopt_distro_provider() is distro_provider
    assert seen == [distro_provider]


def test_destination_names_are_case_insensitive():
    assert telemetry.destination_name({"TELEMETRY_DESTINATION": " CloudWatch "}) == telemetry.CLOUDWATCH
    assert telemetry.destination_name({}) == "none"
