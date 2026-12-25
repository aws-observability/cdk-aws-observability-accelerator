"""Deterministic OpenAI-compatible model server for fixture mode.

It answers ``POST /v1/chat/completions`` (streaming and non-streaming) without any
network call or cost. The first turn always asks for the ``lookup_eks_runbook`` tool;
once a tool result is present it returns a fixed answer built from that result. Token
usage is derived from word counts so repeated runs report the same numbers.
"""

from __future__ import annotations

import json
from typing import Any, Iterator

from fastapi import FastAPI
from fastapi.responses import JSONResponse, StreamingResponse

from runbook import choose_topic

TOOL_NAME = "lookup_eks_runbook"
TOOL_CALL_ID = "call_fixture_runbook"
FIXTURE_MODEL = "fixture-model"
CREATED = 1_767_225_600  # fixed timestamp keeps responses byte-for-byte stable

app = FastAPI(title="Fixture model", version="1.0.0")


def _text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(part.get("text", "") for part in content if isinstance(part, dict))
    return ""


def _count_words(messages: list[dict[str, Any]]) -> int:
    return sum(len(_text(message.get("content")).split()) for message in messages)


def plan_reply(messages: list[dict[str, Any]]) -> dict[str, Any]:
    """Return the assistant message the fixture model sends for ``messages``."""
    tool_results = [message for message in messages if message.get("role") == "tool"]
    if tool_results:
        facts = _text(tool_results[-1].get("content")).strip()
        return {"role": "assistant", "content": f"From the EKS runbook: {facts}"}
    question = next((_text(m.get("content")) for m in reversed(messages) if m.get("role") == "user"), "")
    arguments = json.dumps({"topic": choose_topic(question)})
    return {
        "role": "assistant",
        "content": None,
        "tool_calls": [{"id": TOOL_CALL_ID, "type": "function",
                        "function": {"name": TOOL_NAME, "arguments": arguments}}],
    }


def usage_for(messages: list[dict[str, Any]], reply: dict[str, Any]) -> dict[str, int]:
    prompt = 12 + _count_words(messages)
    completion = 8 + len(_text(reply.get("content")).split())
    return {"prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": prompt + completion}


def completion_body(request: dict[str, Any]) -> dict[str, Any]:
    messages = request.get("messages") or []
    reply = plan_reply(messages)
    finish = "tool_calls" if reply.get("tool_calls") else "stop"
    return {
        "id": "chatcmpl-fixture",
        "object": "chat.completion",
        "created": CREATED,
        "model": request.get("model") or FIXTURE_MODEL,
        "choices": [{"index": 0, "message": reply, "finish_reason": finish}],
        "usage": usage_for(messages, reply),
    }
