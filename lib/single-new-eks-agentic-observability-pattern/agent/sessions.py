"""Conversation (session) correlation for the sample agent.

CloudWatch Omni groups traces into Agent sessions by the OpenTelemetry
``session.id`` span attribute, which must be on the root span of every turn
(https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-agent-sessions.html).
Strands Agents copies ``trace_attributes`` onto its own spans but does not
choose a conversation ID, so this module owns that choice.

Session IDs are opaque: either a fresh random value for a new conversation or
a client-supplied value that passes a strict character check. Nothing here
reads or logs prompt or response text.
"""

from __future__ import annotations

import contextlib
import contextvars
import re
import secrets
from collections.abc import Iterator

from opentelemetry import trace
from opentelemetry.sdk.trace import SpanProcessor

# The only attribute Omni uses for session grouping. gen_ai.conversation.id is
# harmless but ignored by Omni, so it is not set.
SESSION_ATTRIBUTE = "session.id"

# Client-supplied IDs are propagated only when they look like an opaque token.
# Anything else (free text, e-mail addresses, very long values) is rejected so
# that conversation content cannot leak into a span attribute.
_SESSION_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$")


class InvalidSessionId(ValueError):
    """Raised when a client supplies a session ID that is not an opaque token."""


def new_session_id() -> str:
    """Return a fresh, opaque session ID for a new conversation."""
    return f"sess-{secrets.token_hex(16)}"


def resolve_session_id(client_value: str | None) -> tuple[str, bool]:
    """Return ``(session_id, is_new)`` for one turn.

    ``None`` or an empty string starts a new conversation; any other value is
    reused verbatim after validation so every turn of one conversation carries
    the same ID regardless of which pod serves it.
    """
    if client_value is None or client_value == "":
        return new_session_id(), True
    if not _SESSION_ID_PATTERN.fullmatch(client_value):
        raise InvalidSessionId("session_id must be 8-128 characters of [A-Za-z0-9._:-]")
    return client_value, False


_current_session: contextvars.ContextVar[str | None] = contextvars.ContextVar("session_id", default=None)


class SessionSpanProcessor(SpanProcessor):
    """Copy the active turn's session ID onto every span started in that turn.

    Add it to the distribution's tracer provider (do not create another
    provider). It covers spans that the agent framework starts during the turn,
    such as Strands ``invoke_agent``, ``chat`` and ``execute_tool`` spans.
    """

    def on_start(self, span, parent_context=None) -> None:  # noqa: D401 - SDK hook
        session_id = _current_session.get()
        if session_id is not None:
            span.set_attribute(SESSION_ATTRIBUTE, session_id)

    def on_end(self, span) -> None:
        return None

    def shutdown(self) -> None:
        return None

    def force_flush(self, timeout_millis: int = 30000) -> bool:
        return True


@contextlib.contextmanager
def turn(session_id: str) -> Iterator[dict[str, str]]:
    """Scope one conversation turn to ``session_id``.

    The span that is current when the turn starts is the HTTP server span that
    ``opentelemetry-instrument`` creates for the request, which is the root
    span of the turn, so the attribute is set on it explicitly. Spans started
    inside the block get it from :class:`SessionSpanProcessor`. The yielded
    mapping is meant for ``Agent(trace_attributes=...)``.
    """
    root = trace.get_current_span()
    if root.is_recording():
        root.set_attribute(SESSION_ATTRIBUTE, session_id)
    token = _current_session.set(session_id)
    try:
        yield {SESSION_ATTRIBUTE: session_id}
    finally:
        _current_session.reset(token)


def turn_log_record(session_id: str, trace_id: str, pod: str, is_new: bool, duration_ms: float) -> dict[str, object]:
    """Return the only fields the sample logs for a turn.

    IDs and timings are enough to inspect session grouping; prompt and answer
    text are deliberately absent so logs never retain conversation content.
    """
    return {
        "event": "agent_turn",
        SESSION_ATTRIBUTE: session_id,
        "new_session": is_new,
        "trace_id": trace_id,
        "pod": pod,
        "duration_ms": round(duration_ms, 1),
    }
