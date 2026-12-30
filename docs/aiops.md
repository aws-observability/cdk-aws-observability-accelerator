---
title: AIOps investigations
description: Explore planned accelerators for investigating infrastructure and workload incidents with telemetry, deployment history and AWS Ops Agent.
delivery_status: Planned accelerators
assistant_task: "Ask what alerted, when it started and what changed. Use this roadmap to identify an investigation pattern and the evidence it would need. Label proposed integrations and point me to the tracking issue."
---

# AIOps investigations

A service starts returning errors after a deployment. Did the new release fail, did the cluster run out of capacity, or did an upstream service become unhealthy? The planned AIOps accelerators collect evidence for an operator to test each explanation. [AIOps backlog][backlog]

## Bring evidence from either AI environment

For self-managed inference, compare device utilization with the serving queue and the time of a rollout. For a managed model, start with Bedrock invocation latency and throttles. For an AgentCore agent, follow one session into its model and tool spans. Keep the time window and resource identity when handing an incident to an investigator. [Self-managed AI](self-managed-ai.md) · [Managed AI](managed-ai.md)

## Choose an investigation

| Starting point | What the proposed pattern investigates |
| --- | --- |
| A Prometheus alert or CloudWatch alarm | Create one incident for an alert episode, preserve its source, and record recovery. [Alert intake][alerts] |
| An unhealthy EKS workload | Use a read-only investigator to compare scheduling events, node capacity and application health. [EKS investigator][eks] |
| An incident in CloudWatch Omni | Hand the incident to AWS Ops Agent and follow the investigation status and evidence. [Managed investigation][ops] |
| An incident near a release | Line up deployment changes, CloudTrail activity and relevant AWS Health events. Add a Security Hub finding when it identifies the affected resource. [Change timeline][timeline] · [Security context][security] |

## Try an investigation with a deployed stack

Start with an available [EKS accelerator](patterns/index.md). Check which targets report [metrics](metrics.md), search [workload logs](logs.md) around the first error, then follow a sampled request in [traces](tracing.md). Record the resource, time window and trace ID so another operator can reproduce your findings.

For a guided example of agent-assisted investigation, the AWS AppMod Blueprints workshop provides an upstream implementation. The proposed CDK integrations and acceptance tests are tracked in this project's backlog. [AIOps agent workshop][workshop]

[backlog]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues?q=is%3Aissue%20is%3Aopen%20label%3Aaiops
[alerts]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/251
[eks]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/252
[ops]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/253
[timeline]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/255
[security]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/254
[workshop]: https://github.com/aws-samples/appmod-blueprints/tree/v0.5.2/workshop/aiops-agent
