---
title: Managed AI on Amazon Bedrock and AgentCore
description: Find the right evidence for a Bedrock model invocation, an AgentCore session or a policy decision, and follow the planned CDK accelerators.
delivery_status: Planned accelerators
assistant_task: "Ask whether I am diagnosing a Bedrock model call, an AgentCore session, an evaluation or a tool policy decision. Identify the service evidence I can inspect today and the planned CDK accelerator for that task."
---

# Managed AI on Amazon Bedrock and AgentCore

When AWS hosts the model or agent runtime, start with the part of the request you can observe. A model invocation has a latency and token count. An agent session can contain several model and tool calls. Choose the scope that fits the question before comparing the evidence.

## Amazon Bedrock model invocations

If a model call slows down, start in the caller's account and Region. Compare invocation latency, invocation volume, throttles and token usage in CloudWatch for the relevant model and time window. These are aggregate signals. To identify an individual slow request, use evidence from the caller. [Bedrock Runtime metrics][metrics] · [CloudWatch Model Invocations][invocations]

A planned standalone CDK dashboard will support teams calling Bedrock directly. A separate pattern will follow an instrumented EKS application into a Bedrock model call in CloudWatch Omni. [Standalone model dashboard][dashboard] · [EKS caller trace][caller]

## Amazon Bedrock AgentCore

For a slow or incorrect answer from an agent, follow the session into its model calls and tool spans. The [standalone AgentCore track](agentcore.md) covers an existing Runtime or an agent deployed from your container image. It also covers online evaluations and hosted experiments for comparing agent versions. [Agent telemetry in CloudWatch Omni][omni]

## Greenlight policies and guardrails

For an unexpected tool decision, identify where the policy ran. The proposed Greenlight patterns capture decisions at AgentCore Gateway or inside Strands Box in a Runtime revision. For a model-level intervention, follow the separate Bedrock Guardrails proposal. [Gateway policy][gateway] · [Policy inside Runtime][box] · [Guardrail evidence][guardrails]

To carry a managed-service symptom into an investigation, see [AIOps investigations](aiops.md).

[metrics]: https://docs.aws.amazon.com/bedrock/latest/userguide/monitoring-runtime-metrics.html
[invocations]: https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/model-invocations.html
[dashboard]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/258
[caller]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/233
[omni]: https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-ai-agent-telemetry.html
[gateway]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/244
[box]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/249
[guardrails]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/245
