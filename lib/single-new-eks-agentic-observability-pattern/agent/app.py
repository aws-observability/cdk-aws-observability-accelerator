"""Sample Strands agent served over HTTP for the agentic observability patterns.

``POST /invoke`` runs one agent turn: the model asks for the read-only
``lookup_eks_runbook`` tool, then answers from its result. Every model call goes to an
OpenAI-compatible gateway (Bifrost) with the W3C ``traceparent`` of the active span, so
the gateway's spans join the agent's trace.

``MODEL_MODE=fixture`` (default) asks the gateway for the deterministic fixture model;
``MODEL_MODE=bifrost`` asks for an Amazon Bedrock model with a bounded ``max_tokens``.
"""

from __future__ import annotations

import json
import logging
import os
import socket
import time
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

import telemetry

telemetry.configure()

import httpx2  # noqa: E402  (telemetry must be configured before Strands is imported)
from fastapi import FastAPI, HTTPException  # noqa: E402
from pydantic import BaseModel, Field  # noqa: E402
from strands import Agent, tool  # noqa: E402
from strands.models.openai import OpenAIModel  # noqa: E402

import runbook  # noqa: E402
import sessions  # noqa: E402

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("agent")

AGENT_NAME = os.getenv("AGENT_NAME", "eks-sample-agent")
MODEL_MODE = os.getenv("MODEL_MODE", "fixture").strip().lower()
GATEWAY_URL = os.getenv("MODEL_GATEWAY_URL", "http://bifrost.llm-gateway.svc.cluster.local:8080").rstrip("/")
DEFAULT_MODEL_IDS = {"fixture": "openai/fixture-model", "bifrost": "bedrock/us.anthropic.claude-haiku-4-5-20251001-v1:0"}
SYSTEM_PROMPT = (
    "You are a read-only Amazon EKS troubleshooting assistant. Always call lookup_eks_runbook once "
    "with the most relevant topic, then answer in at most three sentences using only its result."
)

if MODEL_MODE not in DEFAULT_MODEL_IDS:
    raise ValueError(f"MODEL_MODE must be one of {sorted(DEFAULT_MODEL_IDS)}, got {MODEL_MODE!r}")

MODEL_ID = os.getenv("MODEL_ID") or DEFAULT_MODEL_IDS[MODEL_MODE]
MAX_TOKENS = int(os.getenv("MODEL_MAX_TOKENS", "256"))
POD_NAME = os.getenv("POD_NAME") or socket.gethostname()


@tool
def lookup_eks_runbook(topic: str) -> str:
    """Look up the read-only EKS runbook entry for a topic.

    Args:
        topic: One of pod-crashloop, image-pull, pending-pod or dns.
    """
    return runbook.lookup(topic)


class GatewayModel(OpenAIModel):
    """OpenAI-compatible model client that propagates trace context to the gateway.

    Strands opens a new OpenAI client for every request; each one gets an HTTP client
    whose request hook injects the active span's ``traceparent``. This works with any
    HTTP stack the OpenAI SDK uses, without auto-instrumentation.
    """

    def _resolve_client_args(self) -> dict[str, Any]:
        args = dict(super()._resolve_client_args())
        args["http_client"] = httpx2.AsyncClient(
            timeout=httpx2.Timeout(60.0, connect=5.0),
            event_hooks={"request": [telemetry.inject_trace_headers_hook]},
        )
        return args


def build_model() -> GatewayModel:
    return GatewayModel(
        client_args={"base_url": f"{GATEWAY_URL}/v1", "api_key": os.getenv("MODEL_GATEWAY_API_KEY", "in-cluster")},
        model_id=MODEL_ID,
        params={"max_tokens": MAX_TOKENS, "temperature": 0},
    )


def build_agent(session_id: str) -> Agent:
    """A fresh agent per request keeps runs independent and deterministic."""
    return Agent(
        name=AGENT_NAME,
        model=build_model(),
        tools=[lookup_eks_runbook],
        system_prompt=SYSTEM_PROMPT,
        callback_handler=None,
        trace_attributes={
            "session.id": session_id,
            "agent.model_mode": MODEL_MODE,
            "k8s.pod.name": POD_NAME,
        },
    )


class InvokeRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=2000)
    session_id: str | None = Field(default=None, max_length=128)


class InvokeResponse(BaseModel):
    answer: str
    trace_id: str
    session_id: str
    pod: str


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    yield
    telemetry.shutdown()  # flush buffered spans before the pod exits


app = FastAPI(title="EKS sample agent", version="1.0.0", lifespan=lifespan)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok", "agent": AGENT_NAME, "model_mode": MODEL_MODE}


@app.post("/invoke", response_model=InvokeResponse)
def invoke(request: InvokeRequest) -> InvokeResponse:
    # A null session_id starts a new conversation; any replica can serve a later turn
    # because the client sends the same opaque ID back.
    try:
        session_id, is_new = sessions.resolve_session_id(request.session_id)
    except sessions.InvalidSessionId as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    started = time.perf_counter()
    with sessions.turn(session_id):
        agent = build_agent(session_id)
        try:
            result = agent(request.prompt)
        except Exception as error:  # the trace keeps the details; the caller gets a generic error
            logger.exception("agent invocation failed")
            raise HTTPException(status_code=502, detail=f"agent invocation failed: {type(error).__name__}") from error
    span = agent.trace_span
    trace_id = format(span.get_span_context().trace_id, "032x") if span is not None else ""
    logger.info(json.dumps(sessions.turn_log_record(
        session_id, trace_id, POD_NAME, is_new, (time.perf_counter() - started) * 1000)))
    return InvokeResponse(answer=str(result).strip(), trace_id=trace_id, session_id=session_id, pod=POD_NAME)

