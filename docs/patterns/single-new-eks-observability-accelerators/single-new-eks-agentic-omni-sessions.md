---
title: "AI agent sessions in CloudWatch Omni"
description: "Send agent spans with a session.id to CloudWatch and follow a multi-turn conversation in Omni Agent sessions."
advisor_base: "single-new-eks-agentic-observability"
advisor_context: '{"agentObservability":{"telemetryDestination":"cloudwatch","environment":"dev","agentReplicas":2,"modelMode":"fixture"}}'
---

# AI agent sessions in CloudWatch Omni

## Objective

Follow one conversation with an EKS-hosted agent across several turns in **CloudWatch Omni → Agent sessions**, even when different pods serve the turns.

This guide adds a `cloudwatch` telemetry destination to the [AI agent traces in Langfuse](./single-new-eks-agentic-observability.md) pattern. The sample Strands agent runs as two replicas behind one Kubernetes Service, exports its spans directly from the AWS Distro for OpenTelemetry (ADOT) Python distribution to the X-Ray OTLP endpoint, and sets an opaque `session.id` on the root span of every turn. Omni groups traces into sessions using that attribute ([Agent sessions](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-agent-sessions.html)).

The destination is opt-in. Without it the pattern keeps its default destination and no CloudWatch resources are created.

## Architecture

![Agent sessions in CloudWatch Omni](../../images/architecture/single-new-eks-agentic-omni-sessions.svg)

```mermaid
flowchart LR
%% accelerator-map
accTitle: AI agent sessions in CloudWatch Omni
accDescr: Two agent pods export spans tagged with session.id to the X-Ray OTLP endpoint, which writes them to a custom spans log group that CloudWatch Omni reads as Agent sessions.
  subgraph route_a["Agent turns to Omni Agent sessions"]
    eks_a0["Amazon EKS agent pods (2 replicas)"] -->|export OTLP spans with session.id| xray_a1["AWS X-Ray OTLP traces endpoint"] -->|writes spans| cw_a2["Amazon CloudWatch Logs spans log group"] -->|groups traces by session.id| cw_a3["Amazon CloudWatch Omni Agent sessions"]
  end
```

| Component | Created by | Notes |
| --- | --- | --- |
| Agent `Deployment` (2 replicas) and `Service` | This pattern | Container starts under `opentelemetry-instrument`; ADOT Python `aws-opentelemetry-distro>=0.20.0`. |
| Spans log group (default `/agentic-observability/<serviceName>/spans`, 7-day retention) | This pattern | X-Ray does not create it; it must exist before the agent starts. |
| IAM role with `AWSXrayWriteOnlyAccess` plus `logs:CreateLogStream`/`logs:PutLogEvents` on the spans log group, bound to the agent service account with EKS Pod Identity | This pattern | Pod Identity is built into EKS Auto Mode. |
| Transaction Search (`AWS::XRay::TransactionSearchConfig` and a CloudWatch Logs resource policy) | This pattern **only** when `enableTransactionSearch` is `true` | Account- and Region-wide setting; usually owned by the account administrator. |
| Omni space, Dataset integration, SSO and members | Space owner, outside this stack | Never created, changed or deleted by this pattern. |

### How a turn gets its session

1. The client sends `POST /invoke` with `{"prompt": "...", "session_id": null}` for a new conversation. The agent generates a fresh opaque ID (`sess-` followed by 32 hex characters) and returns it.
2. The client sends the same `session_id` on every following turn. Any replica can serve it; the agent keeps no per-session state in the pod.
3. Under `opentelemetry-instrument` the FastAPI server span for `POST /invoke` is the root span of the turn. The agent sets `session.id` on that span, passes it to Strands as `trace_attributes`, and a span processor copies it to every span started during the turn (`invoke_agent`, `chat`, `execute_tool`).
4. Client-supplied IDs are accepted only if they are 8–128 characters of `[A-Za-z0-9._:-]`, so free text such as an e-mail address cannot become a span attribute. The agent logs only the session ID, trace ID, pod name and duration of each turn, never prompt or answer text.

**What Strands supplies automatically.** Strands Agents creates the `invoke_agent <name>`, `execute_event_loop_cycle`, `chat` and `execute_tool <tool>` spans with `gen_ai.*` attributes, and copies any `trace_attributes` you pass to its `Agent` onto them ([Strands traces](https://strandsagents.com/latest/documentation/docs/user-guide/observability-evaluation/traces/)). It does not choose a conversation ID for you, and it does not tag the HTTP server span that is the root of the trace in a web service, so the application must do both. Omni uses only `session.id`; `gen_ai.conversation.id` is ignored for grouping.

## Prerequisites

- Everything in the [AI agent traces in Langfuse prerequisites](./single-new-eks-agentic-observability.md#prerequisites) (AWS CLI, kubectl, CDK, Node.js, Docker for the agent image).
- **An existing CloudWatch Omni space** in the same account and Region as the cluster, with its CloudWatch Dataset integration. Setting up a space with the [single-account setup guide](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-set-up-omni-for-a-single-account.html) creates the integration. Forwarding is same-account and same-Region, and log groups in the Delivery log class do not forward ([Send telemetry to CloudWatch Omni](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-telemetry.html)). The spans log group this pattern creates is in the Standard class.
- **Transaction Search enabled** in the account and Region. Traces sent before it is enabled are not searchable, and spans that reach the log group do not appear under Agent traces without it ([Send AI agent telemetry](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-ai-agent-telemetry.html)). Check it with:

  ```bash
  aws xray get-trace-segment-destination --region $AWS_REGION
  ```

  Expected output when it is active:

  ```json
  {
      "Destination": "CloudWatchLogs",
      "Status": "ACTIVE"
  }
  ```

  If it is not active, ask the account administrator to [enable Transaction Search](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Enable-TransactionSearch.html), or set `enableTransactionSearch: true` (below) in an account you own. It takes about 10 minutes to take effect.
- **Region**: one where sending spans to your own log group is available; see the list in [Sending spans to your own log group](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Transaction-Search-custom-log-group.html#CloudWatch-Transaction-Search-custom-log-group-regions) (for example `us-east-1`, `us-west-2`, `eu-west-1`) and where your Omni space is.
- **IAM for the deploying principal**: permission to create IAM roles, CloudWatch Logs log groups and EKS Pod Identity associations, in addition to what the base pattern needs. With `enableTransactionSearch`, also `logs:PutResourcePolicy`, `xray:UpdateTraceSegmentDestination` and `xray:UpdateIndexingRule` (the full list is in [Enable transaction search](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Enable-TransactionSearch.html#Enable-TransactionSearch-prerequisites)).
- **IAM for the agent pods** is created by the stack: the AWS managed policy `AWSXrayWriteOnlyAccess` and `logs:CreateLogStream` and `logs:PutLogEvents` on the spans log group only.
- **Omni access** for the operator who follows the walkthrough: membership in the space with access to Agent sessions and Agent traces ([Control access to your space](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-control-access-to-your-space.html)).

## Deploy

Follow the [AI agent traces in Langfuse deployment steps](./single-new-eks-agentic-observability.md) and select the `cloudwatch` destination in the `agentObservability` context, either in `cdk.json` or on the command line. Omni requires the same account and Region as the space.

```bash
export AWS_REGION=us-west-2   # a Region with your Omni space and custom spans log groups
make pattern single-new-eks-agentic-observability deploy -c agentObservability='{
  "telemetryDestination": "cloudwatch",
  "environment": "dev",
  "agentReplicas": 2,
  "modelMode": "fixture"
}'
```

`agentObservability` options this guide adds:

| Option | Default | Description |
| --- | --- | --- |
| `telemetryDestination` | `langfuse` | `cloudwatch` selects this guide's path. |
| `environment` | `dev` | `deployment.environment.name`. Use one exact name per stage. |
| `agentReplicas` | `1` | Use `2` or more to see one conversation served by several pods. |
| `cloudWatch.logGroupName` | `/agentic-observability/eks-sample-agent/spans` | Custom spans log group created by the stack. Cannot be `aws/spans`. |
| `cloudWatch.logStreamName` | `eks-sample-agent` | Value of `x-aws-log-stream`. |
| `cloudWatch.retentionDays` | `7` | A CloudWatch Logs retention value. |
| `cloudWatch.enableTransactionSearch` | `false` | Creates `AWS::XRay::TransactionSearchConfig` and the documented CloudWatch Logs resource policy. **Account-wide**; leave off when Transaction Search is already active or owned by someone else. |
| `cloudWatch.indexingPercentage` | `1` | Span indexing percentage when `enableTransactionSearch` is `true`. |
| `captureContent` | `false` | When `true`, also sets `AWS_GENAI_CONTENT_EXTRACTION_OPT_OUT=true`. |

The agent container receives exactly the variables documented for Amazon EKS in [Send AI agent telemetry](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-ai-agent-telemetry.html#omni-send-ai-agent-telemetry-amazon-eks):

```text
AGENT_OBSERVABILITY_ENABLED=true
OTEL_PYTHON_DISTRO=aws_distro
OTEL_PYTHON_CONFIGURATOR=aws_configurator
OTEL_RESOURCE_ATTRIBUTES=service.name=eks-sample-agent,deployment.environment.name=dev,aws.log.group.names=/agentic-observability/eks-sample-agent/spans,k8s.pod.name=$(POD_NAME)
OTEL_EXPORTER_OTLP_TRACES_HEADERS=x-aws-log-group=/agentic-observability/eks-sample-agent/spans,x-aws-log-stream=eks-sample-agent
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_TRACES_EXPORTER=otlp
OTEL_LOGS_EXPORTER=none
OTEL_METRICS_EXPORTER=none
```

and starts with `opentelemetry-instrument uvicorn app:app ...`. The image is built from `agent/requirements-cloudwatch.txt`, which pins `aws-opentelemetry-distro==0.24.0` (the documented minimum is 0.20.0). In this mode the Bifrost gateway does not export its own spans; the agent's `chat` spans record each model call.

## Verify: bounded live smoke test

The smoke test sends two interleaved synthetic conversations of three turns each (six requests, fixture model, no Bedrock cost) and then reads only IDs from the spans log group.

```bash
aws eks update-kubeconfig --name coa-e2e-223-observability-accelerator --region $AWS_REGION --kubeconfig /tmp/agentic.kubeconfig  # use your stack's cluster name
export KUBECONFIG=/tmp/agentic.kubeconfig
kubectl -n agents rollout status deploy/eks-sample-agent
kubectl -n agents get pods -l app.kubernetes.io/name=eks-sample-agent -o wide   # two Running replicas
kubectl -n agents port-forward --address 127.0.0.1 svc/eks-sample-agent 8080:8080 &
```

A port-forward pins one pod. To have the Service balance turns across replicas, run the client in the cluster:

```bash
kubectl -n agents run session-smoke --rm -i --restart=Never --image=public.ecr.aws/docker/library/python:3.12-slim -- python - <<'EOF'
import json, urllib.request
url = "http://eks-sample-agent.agents:8080/invoke"
ids = {}
for turn in range(3):
    for conv in ("A", "B"):
        body = json.dumps({"prompt": f"Synthetic turn {turn} for {conv}: pod crashloop", "session_id": ids.get(conv)}).encode()
        reply = json.load(urllib.request.urlopen(urllib.request.Request(url, body, {"content-type": "application/json"})))
        ids.setdefault(conv, reply["session_id"])
        print(conv, reply["session_id"], reply["trace_id"], reply["pod"])
EOF
```

Expected output: two `sess-...` IDs, six distinct trace IDs, and usually both pod names (the Service picks a pod per connection; rerun if one conversation happened to land on a single pod).

Then confirm the spans in the custom log group carry the session and environment (about a minute after the requests):

```bash
QUERY_ID=$(aws logs start-query --region $AWS_REGION \
  --log-group-name /agentic-observability/eks-sample-agent/spans \
  --start-time $(( $(date +%s) - 900 )) --end-time $(date +%s) \
  --query-string 'fields traceId, `attributes.session.id` as session, `resource.attributes.deployment.environment.name` as env, `resource.attributes.k8s.pod.name` as pod
    | filter name = "POST /invoke" | sort @timestamp asc' --query queryId --output text)
sleep 10; aws logs get-query-results --region $AWS_REGION --query-id $QUERY_ID
```

Every row must show one of the two session IDs and `env` = `dev`, and the trace IDs must match the ones the client printed.

### What was verified, and where

| Step | Verified | How |
| --- | --- | --- |
| Fresh opaque ID per new conversation, client IDs propagated, non-opaque IDs rejected, `session.id` on every span of a turn, missing-session-ID symptom | Locally | `agent/tests/test_sessions.py`, `agent/tests/test_agent_sessions.py` (pytest, no network) |
| Two replicas, two interleaved conversations, grouping by `session.id` yields exactly each conversation's turns in order, distinct trace IDs, no prompt text in spans | Locally (kind) and live | kind cluster with an OpenTelemetry Collector file sink standing in for the X-Ray endpoint; then a live Auto Mode cluster in `us-west-2` |
| Spans reach the custom log group through `x-aws-log-group`/`x-aws-log-stream` with Pod Identity credentials, carrying `session.id`, `service.name` and `deployment.environment.name` | Live | The Logs Insights queries above returned all 8 root spans of the smoke test with the right session, `env = dev` and the serving pod |
| Sessions listed in **Omni → Agent sessions** and drill-down into a turn | **Needs a console check** | There is no public API or CLI for the Agent sessions view; follow the walkthrough below in your space |
| `enableTransactionSearch: true` | Synthesis only | Not deployed: it changes an account-wide setting |

## Operator walkthrough in Omni

Requires a live account with an Omni space; these steps follow [Agent sessions](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-agent-sessions.html) and [Monitor agents in the web UI](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-monitor-agents-in-the-web-ui.html).

1. Sign in to your space and open **Agents**. The sample appears under its `serviceName` (default `eks-sample-agent`). Filter the environment to your `environmentName`; Omni compares values exactly.
2. Choose **Agent sessions**. Each conversation from the smoke test is one session, named by its `session.id`. Two interleaved conversations produce two sessions, each with only its own turns.
3. Select a session. Its turns are listed in order; compare their trace IDs with the `trace_id` values that `POST /invoke` returned and the pod names recorded by the smoke test.
4. Select a turn to open its trace in **Agent traces**. Expand the root `POST /invoke` span to find the `invoke_agent` span and, beneath it, the `chat` (model) and `execute_tool cluster_facts` (tool) spans.

Spans appear in the log group within seconds, and a trace appears in Omni within about five minutes. Transaction Search lists 1 percent of spans in the trace list by default; the spans themselves are all stored.

### Sanitized session/trace example

The local end-to-end run (two replicas, two interleaved conversations) produced root and child spans like the following. Only IDs, names, timings and resource attributes are kept; the sample never records prompt or answer text.

```json
{
  "resource": {
    "service.name": "eks-sample-agent",
    "deployment.environment.name": "dev",
    "aws.log.group.names": "/agentic-observability/eks-sample-agent/spans",
    "k8s.pod.name": "sample-agent-674468454-j68gj"
  },
  "session.id": "sess-bef3a507326d0fa0ea3f8d38c63a7344",
  "turns": [
    {
      "order": 0,
      "traceId": "6b2dc00f226be20d1d339a3f91870cd2",
      "pod": "sample-agent-674468454-j68gj"
    },
    {
      "order": 2,
      "traceId": "6b2dc00fce11bd12cdd770990cef4e48",
      "pod": "sample-agent-674468454-j68gj"
    },
    {
      "order": 4,
      "traceId": "6b2dc01098c7a45c063657fa823c88af",
      "pod": "sample-agent-674468454-j68gj"
    },
    {
      "order": 6,
      "traceId": "6b2dc0103cce4eb44d1129b901dc4be6",
      "pod": "sample-agent-674468454-j68gj"
    },
    {
      "order": 8,
      "traceId": "6b2dc011a75c2dd5e49eec7630d3e151",
      "pod": "sample-agent-674468454-j68gj"
    },
    {
      "order": 10,
      "traceId": "6b2dc0110f8774d6f7b3fb239f246f8a",
      "pod": "sample-agent-674468454-xk8j2"
    }
  ],
  "firstTurnSpans": [
    {
      "spanId": "93752fbecd855a9d",
      "parentSpanId": "",
      "name": "POST /invoke",
      "durationMs": 101.65,
      "attributes": {
        "http.route": "/invoke",
        "session.id": "sess-bef3a507326d0fa0ea3f8d38c63a7344"
      }
    },
    {
      "spanId": "901321c208f00167",
      "parentSpanId": "93752fbecd855a9d",
      "name": "invoke_agent eks-sample-agent",
      "durationMs": 82.83,
      "attributes": {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": "eks-sample-agent",
        "gen_ai.request.model": "openai/fixture-model",
        "session.id": "sess-bef3a507326d0fa0ea3f8d38c63a7344"
      }
    },
    {
      "spanId": "fc46ca6cebe86d95",
      "parentSpanId": "901321c208f00167",
      "name": "execute_event_loop_cycle",
      "durationMs": 66.17,
      "attributes": {
        "gen_ai.operation.name": "execute_event_loop_cycle",
        "session.id": "sess-bef3a507326d0fa0ea3f8d38c63a7344"
      }
    },
    {
      "spanId": "d433a747836abdcf",
      "parentSpanId": "fc46ca6cebe86d95",
      "name": "chat",
      "durationMs": 63.21,
      "attributes": {
        "gen_ai.operation.name": "chat",
        "session.id": "sess-bef3a507326d0fa0ea3f8d38c63a7344",
        "gen_ai.request.model": "openai/fixture-model"
      }
    },
    {
      "spanId": "ac1299c115163647",
      "parentSpanId": "fc46ca6cebe86d95",
      "name": "execute_tool lookup_eks_runbook",
      "durationMs": 0.45,
      "attributes": {
        "gen_ai.operation.name": "execute_tool",
        "gen_ai.tool.name": "lookup_eks_runbook",
        "session.id": "sess-bef3a507326d0fa0ea3f8d38c63a7344"
      }
    },
    {
      "spanId": "2816b2eeefaad2f7",
      "parentSpanId": "901321c208f00167",
      "name": "execute_event_loop_cycle",
      "durationMs": 15.6,
      "attributes": {
        "gen_ai.operation.name": "execute_event_loop_cycle",
        "session.id": "sess-bef3a507326d0fa0ea3f8d38c63a7344"
      }
    },
    {
      "spanId": "5c2e50827cc73c10",
      "parentSpanId": "2816b2eeefaad2f7",
      "name": "chat",
      "durationMs": 15.12,
      "attributes": {
        "gen_ai.operation.name": "chat",
        "session.id": "sess-bef3a507326d0fa0ea3f8d38c63a7344",
        "gen_ai.request.model": "openai/fixture-model"
      }
    }
  ]
}
```

The agent-side spans (`invoke_agent`, `execute_event_loop_cycle`, `chat`, `execute_tool`) come from Strands; `POST /invoke` is the FastAPI server span that `opentelemetry-instrument` creates and that Omni treats as the root of the turn. The outgoing HTTP client spans to the model gateway are omitted above for brevity.

### Inspect grouping with IDs and timings only

Use CloudWatch Logs Insights on the spans log group, without reading any conversation text. Spans in a custom log group use the same format as `aws/spans` ([Sending spans to your own log group](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Transaction-Search-custom-log-group.html#CloudWatch-Transaction-Search-custom-log-group-query)).

Turns per session, in order:

```text
fields @timestamp, traceId, `attributes.session.id` as session, `resource.attributes.k8s.pod.name` as pod, durationNano / 1000000 as ms
| filter name = "POST /invoke"
| sort session asc, @timestamp asc
```

Root spans without a session (the missing-session-ID symptom):

```text
fields @timestamp, traceId, name
| filter name = "POST /invoke" and ispresent(`attributes.session.id`) = 0
| sort @timestamp desc
| limit 20
```

## Troubleshooting

| What you see | Likely cause | What to do |
| --- | --- | --- |
| Every turn appears as its own trace and no session groups them | `session.id` is missing from the root span (the missing-session-ID fixture in `agent/tests/test_sessions.py` reproduces this) | Run the "root spans without a session" query below. If it returns rows, check that the request handler runs inside `sessions.turn()` and that the client sends back the `session_id` it received. |
| One conversation is split into several sessions | The client did not reuse the returned `session_id`, or sent a value that was rejected (HTTP 400) and then started a new conversation | Compare the `session.id` values in the turn logs (`kubectl logs -l app=<agent> --prefix`) for the conversation. |
| Two conversations appear in one session | The client reused one ID for two conversations | Start every new conversation with `"session_id": null`. |
| The environment appears on the application map but not on the agent pages | The telemetry sets the older `deployment.environment` attribute | Use `deployment.environment.name`; this pattern sets it in `OTEL_RESOURCE_ATTRIBUTES`. Check for a second `OTEL_RESOURCE_ATTRIBUTES` that overrides it. |
| The same agent appears twice, or each stage appears as a separate agent | Stages or replicas report different service names | Set the same `serviceName` (`OTEL_SERVICE_NAME` and `service.name`) everywhere. |
| Spans reach the log group but nothing appears under Agent traces or Agent sessions | Transaction Search is not enabled, or was enabled after the spans were sent | Run `aws xray get-trace-segment-destination`, wait 10 minutes after enabling, and send new turns. |
| Only some turns appear in the Agent traces list | Transaction Search indexes 1 percent of spans by default for the trace list | Raise the indexing percentage (`indexingPercentage`) or query the log group directly; all spans are stored. |
| No spans in the log group; exporter errors `403` | The pod uses the node role instead of the Pod Identity role | `kubectl describe pod` must show `AWS_CONTAINER_CREDENTIALS_FULL_URI`; check `aws eks list-pod-identity-associations`. |
| Exporter errors `400` | The spans log group does not exist, or only one of `x-aws-log-group`/`x-aws-log-stream` is sent | Confirm the stack created the log group and that both headers are in `OTEL_EXPORTER_OTLP_TRACES_HEADERS`. |
| Exporter errors `404` | `OTEL_EXPORTER_OTLP_ENDPOINT` already contains `/v1/traces` | Use `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` for a full URL. |

Sources: [Send AI agent telemetry — Troubleshoot missing traces](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-ai-agent-telemetry.html#omni-send-ai-agent-telemetry-step-3-verify-troubleshoot-missing-traces), [Sending spans to your own log group](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Transaction-Search-custom-log-group.html).

## Data protection

- Prompt and response bodies are not recorded by default (`captureContent: false`). In that mode `AWS_GENAI_CONTENT_EXTRACTION_OPT_OUT` is left unset, so the ADOT distribution moves GenAI content off spans into OpenTelemetry log events, and `OTEL_LOGS_EXPORTER=none` drops them. Setting `captureContent: true` adds `AWS_GENAI_CONTENT_EXTRACTION_OPT_OUT=true`, which keeps content on spans for evaluators; review [Protect sensitive data](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-data-protection.html) first. Omni does not detect or redact PII for you.
- `session.id` values are random and carry no user information. Do not use user names, e-mail addresses or ticket numbers as session IDs; the agent rejects values outside `[A-Za-z0-9._:-]`.
- The spans log group has a 7-day retention by default (`retentionDays`). Members of the space can be limited to specific agents with a grant's data scope.

## Cost drivers

- CloudWatch Logs ingestion and storage for the spans log group, and Transaction Search span indexing above the free 1 percent ([CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)).
- The EKS cluster and Auto Mode compute of the base pattern.
- With `modelMode: bifrost`, Amazon Bedrock model invocations (bounded by the base pattern's max-token limit). The default fixture model makes no paid calls.

## Teardown

Delete the stack to remove the agent, its Pod Identity role and association, and the spans log group:

```bash
make pattern single-new-eks-agentic-observability destroy
```

This leaves the Omni space, its Dataset integration, SSO setup, members and unrelated telemetry untouched; the stack never created them. Records already forwarded to the space's Dataset remain until their retention expires. If you set `enableTransactionSearch: true`, deleting the stack also deletes the `AWS::XRay::TransactionSearchConfig` resource it created; the AWS documentation does not describe what that does to the account-wide setting, so leave the option off if another team owns Transaction Search and check `aws xray get-trace-segment-destination` after teardown.
