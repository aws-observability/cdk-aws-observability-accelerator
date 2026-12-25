"""Check one agent trace in Langfuse: agent root, tool span and gateway model spans.

Usage (keys come from the environment, never from arguments):

    LANGFUSE_PUBLIC_KEY=pk-lf-... LANGFUSE_SECRET_KEY=sk-lf-... \
      python3 verify_trace.py --base-url http://127.0.0.1:3000 --trace-id <trace_id>

It reads the Langfuse v4 observations API, prints the trace tree and exits non-zero
if the trace shape, model attribution, single-count usage or content redaction is wrong.
Standard library only, so it runs anywhere Python 3.10+ is installed.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import time
import urllib.parse
import urllib.request

AGENT_ROOT_PREFIX = "invoke_agent "
TOOL_NAME = "lookup_eks_runbook"
CONTENT_PLACEHOLDERS = (None, "", "[REDACTED]", '"[REDACTED]"')


def fetch_observations(base_url: str, trace_id: str, public_key: str, secret_key: str) -> list[dict]:
    query = urllib.parse.urlencode({"traceId": trace_id, "limit": 100, "fields": "core,basic,usage,model,io"})
    request = urllib.request.Request(f"{base_url.rstrip('/')}/api/public/v2/observations?{query}")
    token = base64.b64encode(f"{public_key}:{secret_key}".encode()).decode()
    request.add_header("Authorization", f"Basic {token}")
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)["data"]


def print_tree(observations: list[dict]) -> None:
    ids = {o["id"] for o in observations}
    children: dict[str | None, list[dict]] = {}
    for o in observations:
        parent = o.get("parentObservationId")
        children.setdefault(parent if parent in ids else None, []).append(o)

    def show(o: dict, depth: int) -> None:
        usage = o.get("usageDetails") or {}
        model = o.get("model") or o.get("providedModelName") or ""
        print(f"{'  ' * depth}- [{o['type']}] {o['name']}" + (f" model={model}" if model else "") + (f" usage={usage}" if usage else ""))
        for child in sorted(children.get(o["id"], []), key=lambda c: c["startTime"]):
            show(child, depth + 1)

    for root in sorted(children.get(None, []), key=lambda r: r["startTime"]):
        show(root, 0)
