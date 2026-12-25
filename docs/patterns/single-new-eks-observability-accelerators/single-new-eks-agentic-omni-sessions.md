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

## Prerequisites

- Everything in the [agentic observability pattern prerequisites](./single-new-eks-agentic-observability.md#prerequisites) (AWS CLI, kubectl, CDK, Node.js, Docker for the agent image).
- **An existing CloudWatch Omni space** in the same account and Region as the cluster, with its CloudWatch Dataset integration. Setting up a space on the [Omni setup page](https://setup.cloudwatch-omni.global.app.aws/) creates the integration. Forwarding is same-account and same-Region, and log groups in the Delivery log class do not forward ([Send telemetry to CloudWatch Omni](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-telemetry.html)). The spans log group this pattern creates is in the Standard class.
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
