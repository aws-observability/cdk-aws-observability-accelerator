---
title: AgentCore observability
description: Explore planned accelerators for tracing, evaluating and governing agents on Amazon Bedrock AgentCore Runtime.
delivery_status: Planned accelerators
assistant_task: "Ask whether I need to deploy a new agent or observe an existing Runtime. Use this roadmap to identify the relevant issue, the telemetry I need and how I could verify a result. Distinguish planned accelerators from released CDK stacks."
---

# AgentCore observability

A slow answer can come from the model, a tool, or the Runtime itself. The standalone AgentCore track starts with a single invocation and follows its session, spans and platform metrics in CloudWatch Omni. These patterns are on the [AgentCore delivery roadmap][track]. Each is designed to run independently of Amazon EKS. For direct model calls, see [managed AI on Amazon Bedrock](managed-ai.md#amazon-bedrock-model-invocations).

## Start with your runtime

| What you have | Planned accelerator |
| --- | --- |
| An agent to deploy | Build the sample container or supply an Amazon ECR image. Invoke the new Runtime and follow the request into Omni. [Runtime and image pattern][deploy] |
| An existing AgentCore Runtime | Connect a standalone CloudWatch dashboard to the Runtime you own. Compare invocation errors and latency with the spans your agent emits. [Existing Runtime pattern][observe] |
| An EKS application that calls an agent | Follow one application request across the EKS and AgentCore boundary. [Cross-platform trace pattern][cross] |

## Evaluate an agent change

Use online evaluations to see how a running agent handles sampled sessions. For a release decision, run the same test cases against two agent versions in a hosted experiment. Both proposals connect an evaluation outcome back to the trace that produced it. [Online evaluations][online] · [Hosted experiments][hosted]

## Follow a policy decision

Choose the example that matches where the tool call is enforced. For tools exposed through AgentCore Gateway, the proposed pattern uses a Greenlight-reviewed Dogwood policy at the Gateway. For an agent that runs Strands Box inside AgentCore Runtime, the policy ships in the Runtime image. Each example calls for an allowed tool call, a denied one and a way to roll back the policy. [Gateway enforcement][gateway] · [Strands Box inside Runtime][box]

A separate proposal follows Bedrock model guardrails and Gateway tool-input guardrails. For Strands Box running in Kubernetes, follow the EKS-specific pattern. [Guardrail telemetry][guardrails] · [Strands Box on EKS][eks]

[track]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/250
[deploy]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/241
[observe]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/239
[cross]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/240
[online]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/242
[hosted]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/243
[gateway]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/244
[box]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/249
[guardrails]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/245
[eks]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/247
