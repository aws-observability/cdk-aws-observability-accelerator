---
assistant_task: "Ask which released EKS pattern I want to deploy. Show its checkout commands, prerequisites and verification steps. For standalone AgentCore or AIOps, take me to the appropriate roadmap."
title: Set up AWS CDK
description: Prepare your checkout and AWS environment, inspect a CDK stack and deploy an Amazon EKS observability pattern.
---

# Set up AWS CDK

<a id="aws-cdk-observability-accelerator"></a>
<a id="aws-observability-accelerator-for-cdk"></a>

Choose a [deployable Amazon EKS pattern](patterns/index.md) and use its walkthrough to check your prerequisites. For an AI workload, check [self-managed AI](self-managed-ai.md) for available telemetry patterns or [managed AI](managed-ai.md) for planned Bedrock and AgentCore accelerators. [AIOps investigations](aiops.md) covers incident workflows.

[Release notes](releases/v1.10.0.md) · [Support and feedback](support.md) · [E2E test runs](https://github.com/aws-observability/cdk-aws-observability-accelerator/actions/workflows/e2e.yaml) · [Project license](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/LICENSE)

--8<-- "README.md:cdk-setup"

## Compare EKS architectures

<a id="patterns"></a>
<a id="single-eks-cluster-aws-native-observability-accelerator"></a>
<a id="cloudwatch-on-eks"></a>

Follow cluster metrics and logs into [CloudWatch on EKS](patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-observability.md#architecture).

<a id="single-eks-cluster-open-source-observability-accelerator"></a>
<a id="prometheus-and-grafana-on-eks"></a>

Trace the collector's remote writes and Grafana queries in [Prometheus and Grafana on EKS](patterns/single-new-eks-observability-accelerators/single-new-eks-opensource-observability.md#architecture).

[v1.10.0-notes]: releases/v1.10.0.md
[advisor-guide]: pattern-advisor.md
