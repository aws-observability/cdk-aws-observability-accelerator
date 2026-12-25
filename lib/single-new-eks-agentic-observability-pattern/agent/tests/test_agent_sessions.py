"""Session correlation through the real app: interleaved conversations across two replicas.

The two replicas are simulated by switching the pod identity between requests; each
request is independent, exactly as when the Service balances turns across pods.
"""

from __future__ import annotations

import logging

import pytest

import app as agent_app

PROMPTS = {
    "A": ["My pod keeps restarting with CrashLoopBackOff", "Which logs should I read first?", "And after that?"],
    "B": ["The image pull fails with 403", "Is it the node role?"],
}


def _roots(spans):
    return sorted((s for s in spans.get_finished_spans() if s.parent is None), key=lambda s: s.start_time)


def _turn(client, monkeypatch, pod, prompt, session_id):
    monkeypatch.setattr(agent_app, "POD_NAME", pod)
    response = client.post("/invoke", json={"prompt": prompt, "session_id": session_id})
    assert response.status_code == 200, response.text
    return response.json()


def test_interleaved_conversations_on_two_replicas_group_by_session(client, spans, monkeypatch):
    plan = [("A", "agent-0"), ("B", "agent-1"), ("A", "agent-1"), ("B", "agent-0"), ("A", "agent-0")]
    ids: dict[str, str] = {}
    turns = []
    asked = {"A": 0, "B": 0}
    for conversation, pod in plan:
        prompt = PROMPTS[conversation][asked[conversation]]
        asked[conversation] += 1
        body = _turn(client, monkeypatch, pod, prompt, ids.get(conversation))
        ids.setdefault(conversation, body["session_id"])
        assert body["session_id"] == ids[conversation] and body["pod"] == pod
        turns.append((conversation, body))

    assert ids["A"] != ids["B"]
    assert len({body["trace_id"] for _, body in turns}) == len(plan)
    assert {body["pod"] for conv, body in turns if conv == "A"} == {"agent-0", "agent-1"}

    grouped: dict[str, list[str]] = {}
    for root in _roots(spans):
        grouped.setdefault(root.attributes["session.id"], []).append(format(root.context.trace_id, "032x"))
    assert grouped == {
        ids["A"]: [body["trace_id"] for conv, body in turns if conv == "A"],
        ids["B"]: [body["trace_id"] for conv, body in turns if conv == "B"],
    }
    # The root of each turn records the pod that served it, so a session shows both replicas.
    assert [r.attributes["k8s.pod.name"] for r in _roots(spans)] == [pod for _, pod in plan]


def test_every_span_of_a_turn_carries_its_session_id(client, spans, monkeypatch):
    body = _turn(client, monkeypatch, "agent-0", PROMPTS["A"][0], None)
    finished = spans.get_finished_spans()
    assert {s.name for s in finished} >= {"chat", "execute_tool lookup_eks_runbook"}
    assert {s.attributes.get("session.id") for s in finished} == {body["session_id"]}


def test_a_new_conversation_gets_a_fresh_session_id(client, spans, monkeypatch):
    first = _turn(client, monkeypatch, "agent-0", PROMPTS["A"][0], None)
    second = _turn(client, monkeypatch, "agent-0", PROMPTS["A"][0], None)
    assert first["session_id"] != second["session_id"]
    assert first["session_id"].startswith("sess-")


@pytest.mark.parametrize("bad", ["user@example.com", "two words here"])
def test_a_non_opaque_session_id_is_rejected_before_any_span(client, spans, bad):
    response = client.post("/invoke", json={"prompt": PROMPTS["A"][0], "session_id": bad})
    assert response.status_code == 400
    assert spans.get_finished_spans() == ()


def test_turn_logs_carry_ids_and_timings_but_no_conversation_text(client, spans, monkeypatch, caplog):
    with caplog.at_level(logging.INFO, logger="agent"):
        body = _turn(client, monkeypatch, "agent-1", PROMPTS["B"][0], None)
    records = [r.getMessage() for r in caplog.records if r.name == "agent"]
    assert any(body["session_id"] in m and body["trace_id"] in m and "agent-1" in m for m in records)
    assert not any(PROMPTS["B"][0] in m or body["answer"] in m for m in records)
