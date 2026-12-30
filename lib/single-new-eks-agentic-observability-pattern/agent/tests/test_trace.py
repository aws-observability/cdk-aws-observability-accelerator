"""One synthetic request produces one agent-rooted trace with tool and model spans."""

from __future__ import annotations

from conftest import RECEIVED_HEADERS

PROMPT = "My pod keeps restarting with CrashLoopBackOff, what should I check?"


def _invoke(client, **body):
    response = client.post("/invoke", json={"prompt": PROMPT, **body})
    assert response.status_code == 200, response.text
    return response.json()


def _hex(value: int, width: int) -> str:
    return format(value, f"0{width}x")


def test_one_request_is_one_trace_rooted_at_the_agent(client, spans):
    body = _invoke(client, session_id="session-1")
    finished = spans.get_finished_spans()
    assert {_hex(s.context.trace_id, 32) for s in finished} == {body["trace_id"]}
    roots = [s for s in finished if s.parent is None]
    assert [s.name for s in roots] == ["invoke_agent eks-sample-agent"]
    root = roots[0]
    children = sorted(s.name for s in finished if s.parent is not None)
    assert children == ["chat", "chat", "execute_tool lookup_eks_runbook"]
    assert all(s.parent.span_id == root.context.span_id for s in finished if s.parent is not None)
    assert root.attributes["session.id"] == "session-1"
    assert body["session_id"] == "session-1" and body["pod"] == "test-pod"


def test_orchestration_and_http_framework_spans_are_not_exported(client, spans):
    _invoke(client)
    names = [s.name for s in spans.get_finished_spans()]
    assert not [n for n in names if "event_loop" in n]
    assert not [s for s in spans.get_finished_spans() if s.instrumentation_scope.name == "fastapi"]


def test_model_calls_carry_the_traceparent_of_their_chat_span(client, spans):
    body = _invoke(client)
    chat_ids = {_hex(s.context.span_id, 16) for s in spans.get_finished_spans() if s.name == "chat"}
    calls = [h for h in RECEIVED_HEADERS if "traceparent" in h]
    assert len(calls) == 2
    for headers in calls:
        version, trace_id, parent_id, flags = headers["traceparent"].split("-")
        assert version == "00"
        assert int(flags, 16) & 0x01, "the sampled flag must be set"
        assert trace_id == body["trace_id"]
        assert parent_id in chat_ids


def test_resource_identifies_the_service_and_environment(client, spans):
    _invoke(client)
    resource = spans.get_finished_spans()[0].resource.attributes
    assert resource["service.name"] == "eks-sample-agent-test"
    assert resource["deployment.environment.name"] == "test"


def test_model_usage_is_left_to_the_gateway_so_it_is_counted_once(client, spans):
    _invoke(client)
    for span in spans.get_finished_spans():
        assert not [k for k in span.attributes if k.startswith("gen_ai.usage.")], span.name
    chats = [s for s in spans.get_finished_spans() if s.name == "chat"]
    assert all(s.attributes["gen_ai.request.model"] == "openai/fixture-model" for s in chats)
    assert all(s.attributes["langfuse.observation.type"] == "span" for s in chats)
