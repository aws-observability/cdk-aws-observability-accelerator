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
