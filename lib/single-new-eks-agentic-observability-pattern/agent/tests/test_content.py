"""Prompt, response and tool bodies stay out of telemetry unless explicitly enabled."""

from __future__ import annotations

import runbook
import telemetry

SECRET_PROMPT = "customer 4111-1111 cannot resolve dns for orders.internal"


def _values(span):
    yield from (str(v) for v in span.attributes.values())
    for event in span.events:
        yield event.name
        yield from (str(v) for v in (event.attributes or {}).values())


def test_content_is_redacted_by_default(client, spans):
    response = client.post("/invoke", json={"prompt": SECRET_PROMPT})
    assert response.status_code == 200
    answer = response.json()["answer"]
    assert runbook.RUNBOOK["dns"] in answer
    exported = " ".join(v for s in spans.get_finished_spans() for v in _values(s))
    assert "4111-1111" not in exported
    assert "orders.internal" not in exported
    assert runbook.RUNBOOK["dns"] not in exported
    assert '"dns"' not in exported
    tool = next(s for s in spans.get_finished_spans() if s.name.startswith("execute_tool"))
    assert tool.attributes["gen_ai.tool.call.arguments"] == "[REDACTED]"
    assert tool.attributes["gen_ai.tool.call.result"] == "[REDACTED]"


def test_capture_content_opt_in_drops_the_redaction_token():
    redacted = telemetry.apply_semconv_opt_in({})
    assert telemetry.REDACT_ALL_TOKEN in redacted.split(",")
    captured = telemetry.apply_semconv_opt_in({"CAPTURE_CONTENT": "true"})
    assert telemetry.REDACT_ALL_TOKEN not in captured.split(",")
    assert telemetry.USAGE_ON_MODEL_SPANS_TOKEN in captured.split(",")


def test_an_explicit_allowlist_is_preserved():
    value = telemetry.apply_semconv_opt_in({"OTEL_SEMCONV_STABILITY_OPT_IN": "gen_ai_unredacted_attributes=gen_ai.tool.*"})
    assert value.split(",").count("gen_ai_unredacted_attributes=gen_ai.tool.*") == 1
    assert telemetry.REDACT_ALL_TOKEN not in value.split(",")
