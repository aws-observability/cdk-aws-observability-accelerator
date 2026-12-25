"""Two-service sample for the CloudWatch Omni onboarding walkthrough.

Run as ``python app.py frontend`` or ``python app.py backend``. The OpenTelemetry
Python distro is loaded by the pod (``PYTHONPATH`` points at the auto-instrumentation
``sitecustomize``), so traces, metrics and logs leave through the OTLP exporter that the
``OTEL_*`` environment variables configure. The standard library ``urllib`` client is
instrumented automatically; the WSGI server is wrapped with the OpenTelemetry WSGI
middleware so every request has a server span.
"""
import json
import logging
import os
import sys
import urllib.error
import urllib.request
from wsgiref.simple_server import WSGIRequestHandler, make_server

from opentelemetry import metrics
from opentelemetry.instrumentation.wsgi import OpenTelemetryMiddleware
