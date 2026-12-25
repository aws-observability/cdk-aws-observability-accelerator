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

PORT = int(os.environ.get("PORT", "8080"))
BACKEND_URL = os.environ.get("BACKEND_URL", "http://omni-backend:8080/api/item")

log = logging.getLogger("omni-sample")
logging.getLogger().setLevel(logging.INFO)
logging.getLogger().addHandler(logging.StreamHandler(sys.stdout))

requests_handled = metrics.get_meter("omni-sample").create_counter(
    "omni_sample.requests",
    unit="{request}",
    description="Requests handled by the Omni onboarding sample",
)


def respond(start_response, status, payload):
    body = json.dumps(payload).encode()
    start_response(status, [("Content-Type", "application/json"), ("Content-Length", str(len(body)))])
    return [body]


def backend(environ, start_response):
    if environ.get("PATH_INFO") != "/api/item":
        return respond(start_response, "404 Not Found", {"error": "not found"})
    requests_handled.add(1, {"sample.route": "/api/item"})
    log.info("backend served item widget")
    return respond(start_response, "200 OK", {"item": "widget", "served_by": os.environ.get("HOSTNAME", "")})


def frontend(environ, start_response):
    if environ.get("PATH_INFO") != "/":
        return respond(start_response, "404 Not Found", {"error": "not found"})
    try:
        with urllib.request.urlopen(BACKEND_URL, timeout=5) as reply:
            item = json.load(reply)["item"]
    except (urllib.error.URLError, OSError, ValueError, KeyError) as error:
        requests_handled.add(1, {"sample.route": "/", "sample.outcome": "backend_error"})
        log.error("frontend could not reach backend: %s", error)
        return respond(start_response, "502 Bad Gateway", {"error": "backend unavailable"})
    requests_handled.add(1, {"sample.route": "/", "sample.outcome": "ok"})
    log.info("frontend received %s from backend", item)
    return respond(start_response, "200 OK", {"item": item})


class QuietHandler(WSGIRequestHandler):
    """Skip the per-request access line; the application logs its own record."""

    def log_message(self, *args):
        pass


def main():
    roles = {"frontend": frontend, "backend": backend}
    if len(sys.argv) != 2 or sys.argv[1] not in roles:
        sys.exit("usage: app.py frontend|backend")
    app = OpenTelemetryMiddleware(roles[sys.argv[1]])
    log.info("%s listening on port %d", sys.argv[1], PORT)
    make_server("0.0.0.0", PORT, app, handler_class=QuietHandler).serve_forever()


if __name__ == "__main__":
    main()
