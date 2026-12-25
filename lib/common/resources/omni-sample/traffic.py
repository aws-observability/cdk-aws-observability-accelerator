"""Bounded traffic generator for the CloudWatch Omni onboarding sample.

Sends REQUESTS GET requests to TARGET_URL, one every INTERVAL_SECONDS, then exits.
It is not instrumented, so each frontend server span starts a new trace.
"""
import os
import sys
import time
import urllib.error
import urllib.request

TARGET_URL = os.environ.get("TARGET_URL", "http://omni-frontend:8080/")
REQUESTS = int(os.environ.get("REQUESTS", "60"))
INTERVAL_SECONDS = float(os.environ.get("INTERVAL_SECONDS", "5"))

