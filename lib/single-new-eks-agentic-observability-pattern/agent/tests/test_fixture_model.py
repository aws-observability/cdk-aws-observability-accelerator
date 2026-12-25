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
