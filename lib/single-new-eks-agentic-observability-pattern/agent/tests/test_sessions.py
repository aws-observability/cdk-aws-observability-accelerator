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
