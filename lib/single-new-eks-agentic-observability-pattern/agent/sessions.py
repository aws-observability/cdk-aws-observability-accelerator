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
