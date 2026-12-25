"""OpenTelemetry setup for the sample EKS agent.

One module owns every telemetry decision so that each accelerator pattern only
changes environment variables, never agent code:

* ``TELEMETRY_DESTINATION`` selects the span exporter. ``langfuse`` sends OTLP/HTTP
  directly to a Langfuse project (decentralized pattern); ``none`` keeps spans in
  process only. Other destinations (for example a shared collector or Amazon
  CloudWatch) register an exporter factory in ``EXPORTERS``.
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

logger = logging.getLogger(__name__)

DEFAULT_SERVICE_NAME = "eks-sample-agent"
DEFAULT_ENVIRONMENT = "dev"
