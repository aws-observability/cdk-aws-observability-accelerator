"""OpenTelemetry setup for the sample EKS agent.

One module owns every telemetry decision so that each accelerator pattern only
changes environment variables, never agent code:

* ``TELEMETRY_DESTINATION`` selects the span exporter. ``langfuse`` sends OTLP/HTTP
  directly to a Langfuse project (decentralized pattern); ``none`` keeps spans in
  process only. ``cloudwatch`` runs under ``opentelemetry-instrument`` with the AWS
  Distro for OpenTelemetry, which owns the provider and the X-Ray OTLP exporter; this
  module only attaches Strands and the session processor to it. Other destinations
  register an exporter factory in ``EXPORTERS``.
* Every span of a turn carries that conversation's ``session.id`` (see ``sessions``).
* ``service.name`` (``OTEL_SERVICE_NAME``) and ``deployment.environment.name``
  (``DEPLOYMENT_ENVIRONMENT``) are always set on the resource.
* Prompt, response, tool argument and tool result bodies are redacted unless
  ``CAPTURE_CONTENT=true``.
* Low-value orchestration spans are dropped and their children re-parented, so a
  request reads as agent -> model / tool -> gateway in the trace view.
"""

from __future__ import annotations

import base64
import logging
import os
from collections import OrderedDict
from typing import Callable, Mapping, MutableMapping, Sequence

from opentelemetry import context as otel_context
from opentelemetry import propagate, trace
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, SpanProcessor, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter, SpanExportResult
from opentelemetry.trace import SpanContext

import sessions

logger = logging.getLogger(__name__)

DEFAULT_SERVICE_NAME = "eks-sample-agent"
DEFAULT_ENVIRONMENT = "dev"

# Strands redacts every sensitive gen_ai attribute when this opt-in token is present
# with an empty allowlist.
REDACT_ALL_TOKEN = "gen_ai_unredacted_attributes="
# Keep token usage on the model spans only so a trace total counts each call once.
USAGE_ON_MODEL_SPANS_TOKEN = "gen_ai_usage_on_model_spans_only"

# Span names (case-insensitive substrings) that add orchestration noise but no signal.
NOISE_SPAN_FRAGMENTS = ("execute_event_loop_cycle",)
# Instrumentation scopes whose spans wrap the agent without adding signal. FastAPI's
# built-in request spans would otherwise become the trace root above the agent span.
NOISE_SCOPES = ("fastapi",)
# Token usage attributes. When the gateway reports usage, the agent's own model spans drop
# them so Langfuse counts every model call once.
USAGE_PREFIX = "gen_ai.usage."
MODEL_SPAN_NAME = "chat"


def _truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in ("1", "true", "yes", "on")


def capture_content_enabled(env: Mapping[str, str] = os.environ) -> bool:
    """Prompt and response bodies are recorded only when CAPTURE_CONTENT is true."""
    return _truthy(env.get("CAPTURE_CONTENT"))


def build_resource(env: Mapping[str, str] = os.environ) -> Resource:
    """Resource attributes every destination receives."""
    return Resource.create(
        {
            "service.name": env.get("OTEL_SERVICE_NAME") or DEFAULT_SERVICE_NAME,
            "service.namespace": env.get("SERVICE_NAMESPACE", "agents"),
            "deployment.environment.name": env.get("DEPLOYMENT_ENVIRONMENT") or DEFAULT_ENVIRONMENT,
        }
    )


def apply_semconv_opt_in(env: MutableMapping[str, str] = os.environ) -> str:
    """Set the Strands semantic-convention opt-ins before any Agent is created."""
    tokens = [t.strip() for t in env.get("OTEL_SEMCONV_STABILITY_OPT_IN", "").split(",") if t.strip()]
    wanted = ["gen_ai_latest_experimental", USAGE_ON_MODEL_SPANS_TOKEN]
    if not capture_content_enabled(env) and not any(t.startswith("gen_ai_unredacted_attributes=") for t in tokens):
        wanted.append(REDACT_ALL_TOKEN)
    for token in wanted:
        if token not in tokens:
            tokens.append(token)
    env["OTEL_SEMCONV_STABILITY_OPT_IN"] = ",".join(tokens)
    return env["OTEL_SEMCONV_STABILITY_OPT_IN"]


def is_noise_span(name: str | None, scope: str | None = None) -> bool:
    lowered = (name or "").lower()
    if any(fragment in lowered for fragment in NOISE_SPAN_FRAGMENTS):
        return True
    scope_name = (scope or "").lower()
    return any(scope_name == s or scope_name.startswith(s + ".") for s in NOISE_SCOPES)


def _scope_name(span) -> str:
    scope = getattr(span, "instrumentation_scope", None)
    return getattr(scope, "name", "") or ""


def _copy_span(span: ReadableSpan, *, parent: SpanContext | None, attributes: Mapping) -> ReadableSpan:
    return ReadableSpan(
        name=span.name,
        context=span.get_span_context(),
        parent=parent,
        resource=span.resource,
        attributes=attributes,
        events=span.events,
        links=span.links,
        kind=span.kind,
        status=span.status,
        start_time=span.start_time,
        end_time=span.end_time,
        instrumentation_scope=span.instrumentation_scope,
    )


class TraceShapeProcessor(SpanProcessor):
    """Drop noise spans, re-parent their children and de-duplicate model usage.

    A noise span always starts before its children, so ``on_start`` records each span's
    parent and ``on_end`` walks past dropped ancestors to the nearest kept one. When
    ``gateway_reports_usage`` is true the agent's ``chat`` spans keep their timing and
    model identity but lose ``gen_ai.usage.*`` so the gateway's generation is the only
    one Langfuse counts. Set ``OTEL_KEEP_ALL_SPANS=true`` to export the raw tree.
    """

    def __init__(self, delegate: SpanProcessor, *, keep_all: bool = False,
                 gateway_reports_usage: bool = False, max_tracked: int = 10_000) -> None:
        self._delegate = delegate
        self._keep_all = keep_all
        self._gateway_reports_usage = gateway_reports_usage
        self._max_tracked = max_tracked
        # span_id -> (parent SpanContext or None, is_noise)
        self._lineage: OrderedDict[int, tuple[SpanContext | None, bool]] = OrderedDict()

    def on_start(self, span, parent_context=None) -> None:
        context = span.get_span_context()
        self._lineage[context.span_id] = (span.parent, is_noise_span(span.name, _scope_name(span)))
        while len(self._lineage) > self._max_tracked:
            self._lineage.popitem(last=False)
        self._delegate.on_start(span, parent_context=parent_context)

    def _kept_parent(self, parent: SpanContext | None) -> SpanContext | None:
        while parent is not None:
            entry = self._lineage.get(parent.span_id)
            if entry is None or not entry[1]:
                return parent
            parent = entry[0]
        return None

    def on_end(self, span: ReadableSpan) -> None:
        try:
            self._export(span)
        finally:
            # Children end before their parent, so an ended span's lineage is no longer needed.
            self._lineage.pop(span.get_span_context().span_id, None)

    def _export(self, span: ReadableSpan) -> None:
        if self._keep_all:
            self._delegate.on_end(span)
            return
        if is_noise_span(span.name, _scope_name(span)):
            return
        parent = self._kept_parent(span.parent)
        original = dict(span.attributes or {})
        attributes = original
        if self._gateway_reports_usage and span.name == MODEL_SPAN_NAME:
            attributes = {k: v for k, v in original.items() if not k.startswith(USAGE_PREFIX)}
            attributes["langfuse.observation.type"] = "span"
        if parent is span.parent and attributes is original:
            self._delegate.on_end(span)
        else:
            self._delegate.on_end(_copy_span(span, parent=parent, attributes=attributes))

    def shutdown(self) -> None:
        self._delegate.shutdown()

    def force_flush(self, timeout_millis: int = 30_000) -> bool:
        return self._delegate.force_flush(timeout_millis)


def langfuse_otlp_settings(env: Mapping[str, str] = os.environ) -> tuple[str, dict[str, str]]:
    """Endpoint and headers for Langfuse's OTLP/HTTP traces route.

    Langfuse authenticates OTLP with HTTP Basic auth over ``public_key:secret_key`` and
    reads ``x-langfuse-ingestion-version``. The keys come from a Kubernetes Secret that is
    synchronized from AWS Secrets Manager; they are never baked into the image.
    """
    base_url = (env.get("LANGFUSE_BASE_URL") or "").rstrip("/")
    public_key = env.get("LANGFUSE_PUBLIC_KEY") or ""
    secret_key = env.get("LANGFUSE_SECRET_KEY") or ""
    if not base_url or not public_key or not secret_key:
        raise ValueError("TELEMETRY_DESTINATION=langfuse needs LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY")
    token = base64.b64encode(f"{public_key}:{secret_key}".encode()).decode()
    headers = {
        "Authorization": f"Basic {token}",
        "x-langfuse-ingestion-version": env.get("LANGFUSE_INGESTION_VERSION", "4"),
    }
    return f"{base_url}/api/public/otel/v1/traces", headers


def _langfuse_exporter(env: Mapping[str, str]) -> SpanExporter:
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

    endpoint, headers = langfuse_otlp_settings(env)
    return OTLPSpanExporter(endpoint=endpoint, headers=headers)


class _DiscardingExporter(SpanExporter):
    """Destination ``none``: spans are created (so trace IDs propagate) but not sent."""

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        return SpanExportResult.SUCCESS

    def shutdown(self) -> None:
        return None


# Destination name -> factory. Other patterns add their own entry (for example a shared
# OpenTelemetry Collector or Amazon CloudWatch) without touching the agent.
EXPORTERS: dict[str, Callable[[Mapping[str, str]], SpanExporter]] = {
    "langfuse": _langfuse_exporter,
    "none": lambda env: _DiscardingExporter(),
}


def build_exporter(env: Mapping[str, str] = os.environ) -> SpanExporter:
    destination = destination_name(env)
    try:
        factory = EXPORTERS[destination]
    except KeyError:
        raise ValueError(f"Unsupported TELEMETRY_DESTINATION {destination!r}; choose one of {sorted(EXPORTERS)}") from None
    return factory(env)


def inject_trace_headers(headers: MutableMapping[str, str]) -> MutableMapping[str, str]:
    """Write the active W3C ``traceparent`` (and ``tracestate``) into outgoing headers."""
    propagate.inject(headers, context=otel_context.get_current())
    return headers


async def inject_trace_headers_hook(request) -> None:
    """httpx/httpx2 request event hook used for every call to the model gateway."""
    inject_trace_headers(request.headers)


CLOUDWATCH = "cloudwatch"


def destination_name(env: Mapping[str, str] = os.environ) -> str:
    return (env.get("TELEMETRY_DESTINATION") or "none").strip().lower()


def _adopt_distro_provider() -> TracerProvider:
    """Use the provider that the ADOT distribution registered at startup.

    CloudWatch's guidance is to not create another tracer provider or exporter, and to pass
    the distribution's provider to ``StrandsTelemetry``; a provider Strands creates itself
    never exports.
    https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-ai-agent-telemetry.html
    """
    current = trace.get_tracer_provider()
    if not isinstance(current, TracerProvider):
        raise RuntimeError(
            "TELEMETRY_DESTINATION=cloudwatch needs the ADOT distribution: start the agent with "
            "`opentelemetry-instrument uvicorn app:app ...` and OTEL_PYTHON_DISTRO=aws_distro")
    from strands.telemetry import StrandsTelemetry

    StrandsTelemetry(tracer_provider=current)
    return current


_provider: TracerProvider | None = None


def configure(env: MutableMapping[str, str] = os.environ, *, exporter: SpanExporter | None = None,
              processor_factory: Callable[[SpanExporter], SpanProcessor] = BatchSpanProcessor) -> TracerProvider:
    """Install the global tracer provider once and hand it to Strands.

    Call before creating an Agent. ``exporter`` and ``processor_factory`` let tests use an
    in-memory exporter with a synchronous processor.
    """
    global _provider
    if _provider is not None:
        return _provider
    apply_semconv_opt_in(env)
    if destination_name(env) == CLOUDWATCH and exporter is None:
        provider = _adopt_distro_provider()
        provider.add_span_processor(sessions.SessionSpanProcessor())
        _provider = provider
        logger.info("telemetry destination=cloudwatch content_capture=%s", capture_content_enabled(env))
        return provider
    exporter = exporter or build_exporter(env)
    provider = TracerProvider(resource=build_resource(env))
    provider.add_span_processor(sessions.SessionSpanProcessor())
    provider.add_span_processor(TraceShapeProcessor(
        processor_factory(exporter),
        keep_all=_truthy(env.get("OTEL_KEEP_ALL_SPANS")),
        gateway_reports_usage=(env.get("MODEL_USAGE_SOURCE") or "gateway").lower() == "gateway",
    ))
    trace.set_tracer_provider(provider)
    # Strands reuses the provider (and installs the W3C propagators) instead of adding a
    # second, unfiltered exporter.
    from strands.telemetry import StrandsTelemetry

    StrandsTelemetry(tracer_provider=provider)
    _provider = provider
    logger.info("telemetry destination=%s service=%s content_capture=%s",
                env.get("TELEMETRY_DESTINATION", "none"), build_resource(env).attributes["service.name"],
                capture_content_enabled(env))
    return provider


def shutdown() -> None:
    if _provider is not None:
        _provider.shutdown()
