"""The fixture model is deterministic and needs no network or credentials."""

from __future__ import annotations

import json

import fixture_model
import runbook

QUESTION = [{"role": "system", "content": "be brief"}, {"role": "user", "content": "image pull fails from ECR"}]


def test_first_turn_requests_the_runbook_tool_for_the_matching_topic():
    reply = fixture_model.plan_reply(QUESTION)
    call = reply["tool_calls"][0]
    assert call["function"]["name"] == fixture_model.TOOL_NAME
    assert json.loads(call["function"]["arguments"]) == {"topic": "image-pull"}


def test_second_turn_answers_from_the_tool_result():
    messages = QUESTION + [{"role": "tool", "tool_call_id": fixture_model.TOOL_CALL_ID, "content": runbook.lookup("image-pull")}]
    reply = fixture_model.plan_reply(messages)
    assert reply["content"] == "From the EKS runbook: " + runbook.RUNBOOK["image-pull"]


def test_responses_and_streams_are_identical_across_runs():
    request = {"model": "openai/fixture-model", "messages": QUESTION, "stream": True, "stream_options": {"include_usage": True}}
    assert fixture_model.completion_body(request) == fixture_model.completion_body(dict(request))
    first = list(fixture_model.stream_chunks(request))
    assert first == list(fixture_model.stream_chunks(dict(request)))
    assert first[-1] == "data: [DONE]\n\n"
    usage = json.loads(first[-2][len("data: "):])["usage"]
    assert usage == fixture_model.completion_body(request)["usage"]
    assert usage["total_tokens"] == usage["prompt_tokens"] + usage["completion_tokens"]


def test_the_http_api_matches_the_chat_completions_shape():
    from fastapi.testclient import TestClient

    client = TestClient(fixture_model.app)
    body = client.post("/v1/chat/completions", json={"model": "m", "messages": QUESTION}).json()
    assert body["object"] == "chat.completion" and body["choices"][0]["finish_reason"] == "tool_calls"
    stream = client.post("/v1/chat/completions", json={"model": "m", "messages": QUESTION, "stream": True})
    assert stream.headers["content-type"].startswith("text/event-stream")
    assert client.get("/healthz").json() == {"status": "ok"}


def test_unknown_questions_fall_back_to_a_fixed_topic():
    assert runbook.choose_topic("hello") == runbook.DEFAULT_TOPIC
    assert runbook.lookup("nope").startswith("Unknown topic")
