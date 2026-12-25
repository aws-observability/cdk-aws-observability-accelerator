"""Destination selection, Langfuse OTLP settings and span re-parenting."""

from __future__ import annotations

import base64

import pytest
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

import telemetry

LANGFUSE = {"TELEMETRY_DESTINATION": "langfuse", "LANGFUSE_BASE_URL": "http://langfuse-web.langfuse:3000/",
            "LANGFUSE_PUBLIC_KEY": "pk-lf-test", "LANGFUSE_SECRET_KEY": "sk-lf-test"}


def test_langfuse_uses_basic_auth_and_the_otel_traces_route():
    endpoint, headers = telemetry.langfuse_otlp_settings(LANGFUSE)
    assert endpoint == "http://langfuse-web.langfuse:3000/api/public/otel/v1/traces"
    assert headers["Authorization"] == "Basic " + base64.b64encode(b"pk-lf-test:sk-lf-test").decode()
    assert headers["x-langfuse-ingestion-version"] == "4"


def test_langfuse_exporter_is_built_for_the_langfuse_destination():
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

    assert isinstance(telemetry.build_exporter(LANGFUSE), OTLPSpanExporter)


def test_langfuse_without_keys_fails_fast():
    with pytest.raises(ValueError, match="LANGFUSE_SECRET_KEY"):
        telemetry.langfuse_otlp_settings({"LANGFUSE_BASE_URL": "http://x"})


def test_unknown_destination_is_rejected_and_none_is_the_default():
    with pytest.raises(ValueError, match="Unsupported TELEMETRY_DESTINATION"):
        telemetry.build_exporter({"TELEMETRY_DESTINATION": "zipkin"})
    assert isinstance(telemetry.build_exporter({}), telemetry._DiscardingExporter)


def test_resource_defaults():
    attributes = telemetry.build_resource({}).attributes
    assert attributes["service.name"] == telemetry.DEFAULT_SERVICE_NAME
    assert attributes["deployment.environment.name"] == telemetry.DEFAULT_ENVIRONMENT
