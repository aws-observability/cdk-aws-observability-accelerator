# Agent sessions in CloudWatch Omni

## Objective

Follow one conversation with an EKS-hosted agent across several turns in **CloudWatch Omni → Agent sessions**, even when different pods serve the turns.

This guide extends the [agentic observability pattern](./single-new-eks-agentic-observability.md) with a `cloudwatch` telemetry destination. The sample Strands agent runs as two replicas behind one Kubernetes Service, exports its spans directly from the AWS Distro for OpenTelemetry (ADOT) Python distribution to the X-Ray OTLP endpoint, and sets an opaque `session.id` on the root span of every turn. Omni groups traces into sessions using that attribute ([Agent sessions](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-agent-sessions.html)).

The destination is opt-in. Without it the pattern keeps its default destination and no CloudWatch resources are created.

## Architecture

```mermaid
flowchart LR
%% accelerator-map
accTitle: Agent sessions in CloudWatch Omni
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

**What Strands supplies automatically.** Strands Agents creates the `invoke_agent <name>`, `execute_agent_loop_cycle`, `chat` and `execute_tool <tool>` spans with `gen_ai.*` attributes, and copies any `trace_attributes` you pass to its `Agent` onto them ([Strands traces](https://strandsagents.com/latest/documentation/docs/user-guide/observability-evaluation/traces/)). It does not choose a conversation ID for you, and it does not tag the HTTP server span that is the root of the trace in a web service, so the application must do both. Omni uses only `session.id`; `gen_ai.conversation.id` is ignored for grouping.
