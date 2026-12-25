---
assistant_task: "Ask which metrics backend and time range I am using. Help me choose the first query from this guide and explain how an empty result differs from an unhealthy target."
title: Explore metrics
description: Check which EKS targets are reporting, then narrow a CPU change to a cluster or node.
---

# Explore metrics

## Check which targets are reporting

With [Auto Mode and Grafana](patterns/single-new-eks-observability-accelerators/single-new-eks-automode-opensource-observability.md), the collector writes Prometheus samples to Amazon Managed Service for Prometheus (AMP). Open **Explore** in the pattern's Grafana workspace, select its Prometheus data source, and run this instant query over recent data.

```promql
count by (job) (up)
```

Each result counts discovered scrape targets that reported an `up` series for that job. To count targets whose most recent scrape failed, run `count by (job) (up == 0)`. Check the first query before interpreting an empty second result. An absent job can also mean the target was never discovered or its samples stopped arriving.

## Investigate node CPU

Open the **Nodes** dashboard and select the cluster and interval where you saw the change. Compare nodes over the same interval. On patterns with the accelerator's AMP recording rules and node exporter, this expression shows the five-minute CPU utilization percentage per instance.

```promql
100 * instance:node_cpu_utilisation:rate5m
```

[![Grafana Nodes dashboard from the Auto Mode walkthrough showing CPU and memory for the selected node](patterns/images/automode-nodes.png)](patterns/images/automode-nodes.png)

If the rule returns no data, check for `node_cpu_seconds_total{job="node-exporter"}` in the same data source. Raw samples help distinguish a missing recording rule from a missing scrape target. [Accelerator recording rules](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/lib/common/resources/amp-config/recording-rules.yml)

## Use CloudWatch Container Insights

For the [CloudWatch pattern](patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-observability.md), select the cluster's Region and open **CloudWatch → Container Insights**. Choose the EKS cluster in performance monitoring and inspect node CPU. To discover the available dimension combinations for the classic Container Insights metric in your account, run the read-only command below.

```bash
aws cloudwatch list-metrics --namespace ContainerInsights --metric-name node_cpu_utilization
```

Select the `ClusterName` and node dimensions that match your deployment. CloudWatch's `node_cpu_utilization` is already a percentage. [Container Insights metrics for Amazon EKS](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Container-Insights-metrics-EKS.html)

## Follow a change into logs or traces

Keep the time range and the namespace or service name from the dashboard. Search [workload logs](logs.md) for events in that interval. For an instrumented application, open [sampled traces](tracing.md) to see which operation accounted for a slow request.

## Choose metrics for an AI workload

For a model server on EKS, compare the serving interval with GPU utilization or Neuron device metrics in Grafana. For a Bedrock model, compare service-reported invocation latency and throttles for the model in its Region. Averages across invocations can hide a single slow request. [Self-managed AI metrics](self-managed-ai.md#start-with-a-signal-you-can-deploy) · [Bedrock model metrics](managed-ai.md#amazon-bedrock-model-invocations)
