"""The Langfuse trace checker accepts the expected tree and reports each defect."""

from __future__ import annotations

import verify_trace


def _obs(id, name, parent=None, type="SPAN", usage=None, model=None, output=None):
    return {"id": id, "name": name, "parentObservationId": parent, "type": type, "startTime": id,
            "usageDetails": usage or {}, "model": model, "input": None, "output": output}


def good_trace():
    return [
        _obs("a", "invoke_agent eks-sample-agent"),
        _obs("b", "chat", "a"), _obs("c", "/v1/chat/completions", "b", "GENERATION", model="m"),
        _obs("d", "chat m", "c", "GENERATION", {"input": 5, "output": 2, "total": 7}, "m"),
        _obs("e", "lookup_eks_runbook", "a", "TOOL"),
        _obs("f", "chat", "a"), _obs("g", "/v1/chat/completions", "f", "GENERATION", model="m"),
        _obs("h", "chat m", "g", "GENERATION", {"input": 9, "output": 4, "total": 13}, "m"),
    ]


def test_the_expected_trace_passes():
    assert verify_trace.check(good_trace(), expected_model_calls=2) == []


def test_double_counted_usage_and_captured_content_fail():
    trace = good_trace()
    trace[1]["usageDetails"] = {"input": 5, "output": 2, "total": 7}
    trace[4]["output"] = "runbook text"
    problems = verify_trace.check(trace, expected_model_calls=2)
    assert any("usage must be reported once" in p for p in problems)
    assert any("records output content" in p for p in problems)


def test_a_detached_gateway_span_fails():
    trace = good_trace()
    trace[2]["parentObservationId"] = "missing"
    assert any("expected one agent root" in p for p in verify_trace.check(trace, expected_model_calls=2))
