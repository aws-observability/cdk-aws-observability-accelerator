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

COPY app.py fixture_model.py runbook.py telemetry.py ./

RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin agent
USER 10001

EXPOSE 8080
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log"]
