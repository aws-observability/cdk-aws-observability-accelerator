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

import re
import secrets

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
