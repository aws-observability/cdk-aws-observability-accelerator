"""Deterministic session-correlation tests: no network, no model, no cluster."""

from __future__ import annotations

import pytest
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

import sessions


def test_new_conversation_gets_a_fresh_opaque_id():
    first, first_new = sessions.resolve_session_id(None)
    second, second_new = sessions.resolve_session_id("")
    assert first_new and second_new
    assert first != second
    assert first.startswith("sess-") and len(first) == 37


def test_client_supplied_id_is_propagated_verbatim():
    assert sessions.resolve_session_id("conv-8f2a1c00") == ("conv-8f2a1c00", False)


@pytest.mark.parametrize("value", ["short", "has space in it", "someone@example.com", "x" * 129, "-leading-dash"])
def test_non_opaque_client_ids_are_rejected(value):
    with pytest.raises(sessions.InvalidSessionId):
        sessions.resolve_session_id(value)


class SimulatedPod:
    """One agent replica: its own tracer provider, as in a separate pod."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.exporter = InMemorySpanExporter()
        resource = Resource.create({
            "service.name": "eks-sample-agent",
            "deployment.environment.name": "dev",
            "k8s.pod.name": name,
        })
        self.provider = TracerProvider(resource=resource)
        self.provider.add_span_processor(sessions.SessionSpanProcessor())
        self.provider.add_span_processor(SimpleSpanProcessor(self.exporter))
        self.tracer = self.provider.get_tracer("test")

    def serve(self, session_id: str | None, *, tag_session: bool = True) -> dict[str, str]:
        """Serve one turn the way the app does: server span, then agent and tool spans."""
        resolved, _ = sessions.resolve_session_id(session_id)
        with self.tracer.start_as_current_span("POST /invoke") as root:
            scope = sessions.turn(resolved) if tag_session else _no_session()
            with scope:
                with self.tracer.start_as_current_span("invoke_agent eks_sample_agent"):
                    with self.tracer.start_as_current_span("chat"):
                        pass
                    with self.tracer.start_as_current_span("execute_tool cluster_facts"):
                        pass
            trace_id = format(root.get_span_context().trace_id, "032x")
        return {"session_id": resolved, "trace_id": trace_id, "pod": self.name}


class _no_session:
    def __enter__(self):
        return {}

    def __exit__(self, *exc):
        return False


def _roots(*pods: SimulatedPod):
    spans = [span for pod in pods for span in pod.exporter.get_finished_spans()]
    return sorted((span for span in spans if span.parent is None), key=lambda span: span.start_time)


def test_interleaved_conversations_across_two_pods_stay_separate():
    pod_a, pod_b = SimulatedPod("agent-0"), SimulatedPod("agent-1")
    a1 = pod_a.serve(None)
    b1 = pod_b.serve(None)
    a2 = pod_b.serve(a1["session_id"])  # the other replica serves A's second turn
    b2 = pod_a.serve(b1["session_id"])
    a3 = pod_a.serve(a1["session_id"])
    turns = [a1, b1, a2, b2, a3]

    assert a1["session_id"] != b1["session_id"]
    assert len({turn["trace_id"] for turn in turns}) == len(turns)
    assert {a1["pod"], a2["pod"]} == {"agent-0", "agent-1"}

    roots = _roots(pod_a, pod_b)
    assert all(root.attributes.get("session.id") for root in roots)
    grouped: dict[str, list[str]] = {}
    for root in roots:
        grouped.setdefault(root.attributes["session.id"], []).append(format(root.context.trace_id, "032x"))
    assert grouped == {
        a1["session_id"]: [a1["trace_id"], a2["trace_id"], a3["trace_id"]],
        b1["session_id"]: [b1["trace_id"], b2["trace_id"]],
    }


def test_every_span_in_a_turn_carries_the_session_id_and_nothing_leaks_between_turns():
    pod = SimulatedPod("agent-0")
    first = pod.serve("conv-aaaaaaaa")
    second = pod.serve("conv-bbbbbbbb")
    by_trace: dict[str, set[str]] = {}
    for span in pod.exporter.get_finished_spans():
        by_trace.setdefault(format(span.context.trace_id, "032x"), set()).add(span.attributes.get("session.id"))
    assert by_trace == {first["trace_id"]: {"conv-aaaaaaaa"}, second["trace_id"]: {"conv-bbbbbbbb"}}
    names = {span.name for span in pod.exporter.get_finished_spans()}
    assert {"chat", "execute_tool cluster_facts"} <= names


def test_missing_session_id_fixture_shows_unrelated_traces():
    """Symptom: without session.id each turn is an unrelated trace in Omni.

    Troubleshooting: query the spans for root spans whose session.id is empty
    (see the guide) and confirm the request handler runs inside sessions.turn().
    """
    pod = SimulatedPod("agent-0")
    for _ in range(3):
        pod.serve("conv-cccccccc", tag_session=False)
    roots = _roots(pod)
    assert len(roots) == 3
    assert [root.attributes.get("session.id") for root in roots] == [None, None, None]
    # Grouping by session.id finds no session to put these turns in.
    assert {root.attributes.get("session.id") for root in roots} - {None} == set()


def test_turn_log_record_has_ids_and_timings_only():
    record = sessions.turn_log_record("conv-aaaaaaaa", "0" * 32, "agent-0", False, 12.345)
    assert set(record) == {"event", "session.id", "new_session", "trace_id", "pod", "duration_ms"}
    assert record["duration_ms"] == 12.3
