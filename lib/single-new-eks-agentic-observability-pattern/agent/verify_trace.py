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


def check(observations: list[dict], expected_model_calls: int) -> list[str]:
    """Return a list of problems (empty when the trace has the expected shape)."""
    problems: list[str] = []
    by_id = {o["id"]: o for o in observations}
    roots = [o for o in observations if not o.get("parentObservationId") or o["parentObservationId"] not in by_id]
    if len(roots) != 1 or not roots[0]["name"].startswith(AGENT_ROOT_PREFIX):
        problems.append(f"expected one agent root span, found {[r['name'] for r in roots]}")
        return problems
    root = roots[0]

    def ancestors(o: dict):
        while o.get("parentObservationId") in by_id:
            o = by_id[o["parentObservationId"]]
            yield o

    tools = [o for o in observations if o["name"] == TOOL_NAME]
    if len(tools) != 1 or tools[0].get("parentObservationId") != root["id"]:
        problems.append(f"expected one {TOOL_NAME} span under the agent root, found {len(tools)}")
    agent_chats = [o for o in observations if o["name"] == "chat" and o.get("parentObservationId") == root["id"]]
    if len(agent_chats) != expected_model_calls:
        problems.append(f"expected {expected_model_calls} agent chat spans, found {len(agent_chats)}")
    with_usage = [o for o in observations if (o.get("usageDetails") or {}).get("total")]
    if len(with_usage) != expected_model_calls:
        problems.append(f"usage must be reported once per model call; {len(with_usage)} observations carry usage")
    chat_ids = {c["id"] for c in agent_chats}
    for generation in with_usage:
        if generation["type"] != "GENERATION" or not (generation.get("model") or generation.get("providedModelName")):
            problems.append(f"{generation['name']} carries usage but is not a generation with a model name")
        if not chat_ids.intersection(a["id"] for a in ancestors(generation)):
            problems.append(f"gateway generation {generation['name']} is not under an agent chat span")
    for o in observations:
        for field in ("input", "output"):
            value = o.get(field)
            if value not in CONTENT_PLACEHOLDERS and not (isinstance(value, list) and not value):
                problems.append(f"{o['name']} records {field} content: {str(value)[:80]}")
    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--trace-id", required=True)
    parser.add_argument("--model-calls", type=int, default=2, help="model calls per request (tool call + answer)")
    parser.add_argument("--timeout", type=int, default=120, help="seconds to wait for ingestion")
    args = parser.parse_args()
    public_key, secret_key = os.environ.get("LANGFUSE_PUBLIC_KEY"), os.environ.get("LANGFUSE_SECRET_KEY")
    if not public_key or not secret_key:
        print("Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY.", file=sys.stderr)
        return 2
    deadline = time.time() + args.timeout
    while True:
        observations = fetch_observations(args.base_url, args.trace_id, public_key, secret_key)
        problems = check(observations, args.model_calls)
        if not problems or time.time() > deadline:
            break
        time.sleep(5)
    print(f"trace {args.trace_id}: {len(observations)} observations")
    print_tree(observations)
    for problem in problems:
        print(f"FAIL: {problem}")
    if not problems:
        total = sum((o.get("usageDetails") or {}).get("total", 0) for o in observations)
        print(f"PASS: agent root, tool span, {args.model_calls} gateway generations, {total} tokens counted once, content redacted")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
