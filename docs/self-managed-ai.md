---
title: Self-managed AI on Amazon EKS
description: Inspect accelerator utilization for models you run on EKS and explore planned patterns for training, inference and agent observability.
delivery_status: Available patterns
assistant_task: "Ask whether I run training, inference or an agent on EKS. Identify a released GPU or Inferentia stack where it fits, and separate what its dashboard measures from the workload-level signals on the roadmap."
---

# Self-managed AI on Amazon EKS

When your team runs the model server or training job, you can inspect the devices, pods and application together. A busy GPU tells you the accelerator is working. To explain a slow response, you also need to know when the request entered the queue and when the model returned its first token.

## Start with a signal you can deploy

| Your workload | Available CDK walkthrough | What to look for |
| --- | --- | --- |
| NVIDIA GPUs on EKS | [NVIDIA GPU telemetry][gpu] | Use the DCGM Exporter dashboard in Grafana to see which devices are busy during the time window. |
| Inference on AWS Inferentia | [AWS Inferentia telemetry][inferentia] | Inspect the Neuron monitor's Prometheus metrics for your inference workload. |
| Application services around a model | [All Amazon EKS patterns](patterns/index.md) | Compare service and cluster behavior with CloudWatch or Prometheus and Grafana. |

## Training, serving and agents on the roadmap

- **Inference latency.** Compare time to first token and GPU utilization for vLLM, or queue depth and scaling events for Ray Serve on Inferentia. [vLLM serving][vllm] · [Ray Serve][ray]
- **Training progress.** Correlate a stalled training step with Slurm scheduling, pod placement and device metrics. Trainium instrumentation has its own qualification work. [Distributed training][training] · [Trainium][trainium]
- **Agent behavior.** Follow requests across model and tool spans for an agent your team runs in a pod. The proposals cover OpenTelemetry, open-source backends and CloudWatch Omni. [Open-source LLM tracing][tracing] · [Agent sessions on EKS][agents] · [Strands Box on EKS][box]

If your workload calls a model hosted by Amazon Bedrock or runs an agent on AgentCore Runtime, start at [Managed AI](managed-ai.md). To investigate an alert across the model and the application, see [AIOps investigations](aiops.md).

[gpu]: patterns/single-new-eks-observability-accelerators/single-new-eks-gpu-opensource-observability.md
[inferentia]: patterns/single-new-eks-observability-accelerators/single-new-eks-inferentia-opensource-observability.md
[vllm]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/211
[ray]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/238
[training]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/237
[trainium]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/212
[tracing]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/234
[agents]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/223
[box]: https://github.com/aws-observability/cdk-aws-observability-accelerator/issues/246
