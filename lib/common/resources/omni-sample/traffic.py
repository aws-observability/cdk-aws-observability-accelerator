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


def main():
    ok = 0
    for attempt in range(1, REQUESTS + 1):
        try:
            with urllib.request.urlopen(TARGET_URL, timeout=10) as reply:
                ok += reply.status == 200
        except (urllib.error.URLError, OSError) as error:
            print(f"request {attempt} failed: {error}", flush=True)
        time.sleep(INTERVAL_SECONDS)
    print(f"sent {REQUESTS} requests to {TARGET_URL}, {ok} succeeded", flush=True)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
