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


def _local_tree(**options):
    exporter = InMemorySpanExporter()
    provider = TracerProvider()
    provider.add_span_processor(telemetry.TraceShapeProcessor(SimpleSpanProcessor(exporter), **options))
    tracer = provider.get_tracer("strands.telemetry.tracer")
    with tracer.start_as_current_span("invoke_agent demo"):
        with tracer.start_as_current_span("execute_event_loop_cycle"):
            with tracer.start_as_current_span("execute_event_loop_cycle"):
                with tracer.start_as_current_span("chat") as chat:
                    chat.set_attribute("gen_ai.usage.input_tokens", 10)
                    chat.set_attribute("gen_ai.request.model", "m")
    return {s.name: s for s in exporter.get_finished_spans()}, exporter


def test_noise_spans_are_dropped_and_children_reparented_to_the_nearest_kept_span():
    spans, _ = _local_tree(gateway_reports_usage=True)
    assert set(spans) == {"invoke_agent demo", "chat"}
    assert spans["chat"].parent.span_id == spans["invoke_agent demo"].context.span_id
    assert "gen_ai.usage.input_tokens" not in spans["chat"].attributes
    assert spans["chat"].attributes["gen_ai.request.model"] == "m"


def test_keep_all_exports_the_raw_tree_and_agent_usage_can_stay():
    _, exporter = _local_tree(keep_all=True)
    assert [s.name for s in exporter.get_finished_spans()].count("execute_event_loop_cycle") == 2
    spans, _ = _local_tree(gateway_reports_usage=False)
    assert spans["chat"].attributes["gen_ai.usage.input_tokens"] == 10


def test_inject_trace_headers_writes_a_w3c_traceparent():
    provider = TracerProvider()
    with provider.get_tracer("t").start_as_current_span("chat") as span:
        headers = telemetry.inject_trace_headers({})
    trace_id = format(span.get_span_context().trace_id, "032x")
    assert headers["traceparent"].split("-")[1] == trace_id
