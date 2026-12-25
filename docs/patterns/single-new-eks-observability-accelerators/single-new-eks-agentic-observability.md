# Single Cluster Agentic Observability with Langfuse

## Objective

This pattern traces an AI agent that runs on Amazon EKS. A [Strands Agents](https://strandsagents.com/) agent and the [Bifrost](https://github.com/maximhq/bifrost) LLM gateway both send OpenTelemetry traces straight to [Langfuse](https://langfuse.com/). Neither one goes through a shared collector. The agent puts a W3C `traceparent` header on every model request, so the agent span, the tool span and the gateway and model spans all land in one Langfuse trace.

The pattern deploys:

- An Amazon EKS Auto Mode cluster with the accelerator's AWS-native observability add-ons and control plane logging, the same base as the [AWS Native EKS Auto Mode](single-new-eks-automode-awsnative-observability.md) pattern.
- A sample agent, `eks-sample-agent`. It answers EKS troubleshooting questions with one read-only tool, `lookup_eks_runbook`.
- Bifrost in the `llm-gateway` namespace. It sends model calls to a deterministic fixture model (the default) or to Amazon Bedrock.
- Langfuse in the `langfuse` namespace (self-hosted, the default), or a connection to a Langfuse project you already run.
- External Secrets Operator, which syncs the Langfuse API keys from AWS Secrets Manager into Kubernetes Secrets. Kubernetes manifests never hold a key.

Prompt, response and tool bodies are redacted by default. The traces keep the structure, timings, model name and token usage.
