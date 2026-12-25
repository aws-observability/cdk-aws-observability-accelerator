# Sample agent and fixture model for the agentic observability pattern.
# One image serves both: the agent (default command) and, with
# `uvicorn fixture_model:app`, the deterministic OpenAI-compatible fixture model.
FROM public.ecr.aws/docker/library/python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
