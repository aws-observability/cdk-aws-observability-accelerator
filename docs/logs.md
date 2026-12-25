---
assistant_task: "Ask for the workload, Region, time window and log group. Help me adapt the Logs Insights query in this guide and identify which field could connect a matching event to a trace."
title: Explore logs
description: Find a workload event in CloudWatch Logs Insights, then run the same query from Grafana.
---

# Viewing Logs

## Viewing Logs in CloudWatch Logs Insights

Start with the AWS account, Region, and time range where the workload ran. Open **CloudWatch → Logs Insights**, choose the workload's log group, and run this query. Each row shows when the event occurred and which stream emitted it.

```text
fields @timestamp, @logStream, @message
| sort @timestamp desc
| limit 50
```

The [mixed observability pattern](patterns/single-new-eks-observability-accelerators/single-new-eks-mixed-observability.md) illustrates workload log groups under `/aws/eks/`. The [ADOT container logs walkthrough](patterns/single-new-eks-observability-accelerators/single-new-eks-container-logs-opensource-observability.md) configures a collector to send container events to the stack's log group. Select the group created by the pattern you deployed.

[![Events returned by a Logs Insights query for an EKS workload](patterns/images/mixed-log-results.png)](patterns/images/mixed-log-results.png)

### Find an application event

Add a `filter` line before `sort` to match text your application actually emitted, for example `| filter @message like /checkout/`. If the request includes a trace ID in its logs, search for that exact value. A stream with no matching rows can still be ingesting other events. Remove the filter and expand the time range to check.

### Inspect the control plane

For an imported EKS cluster, its owner configures control plane logging. Set `CLUSTER_NAME` to the existing cluster name and run this read-only check in its AWS Region to see which log types are enabled.

```bash
aws eks describe-cluster --name "$CLUSTER_NAME" --query 'cluster.logging.clusterLogging'
```

When EKS control plane logging is enabled, select `/aws/eks/<cluster-name>/cluster` and inspect the streams for the enabled log types. Audit events and application stdout go to different groups. [EKS control plane logging](https://docs.aws.amazon.com/eks/latest/userguide/control-plane-logs.html)

## Viewing Logs in Grafana

### Using CloudWatch Logs as data source in Grafana

Open **Explore**, select the **CloudWatch** data source, choose **Logs**, and select the same Region, group and time interval. Paste the first query and compare the timestamps with CloudWatch. The Grafana data source role needs permission to query the selected groups. [CloudWatch data source in Amazon Managed Grafana](https://docs.aws.amazon.com/grafana/latest/userguide/using-amazon-cloudwatch-in-AMG.html)

### Example - ADOT collector logs

In a group that contains collector output, select the collector's log stream or filter its stream name. Inspect `@message` for exporter errors during the interval when [metrics](metrics.md) or [traces](tracing.md) stopped appearing.

### Example - Using time series visualizations

Graph the number of matching events per five minutes. Narrow the log groups and time window to control bytes scanned. The result limit controls rows returned. [Logs Insights query syntax](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/CWL_QuerySyntax.html) · [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)

```text
filter @message like /checkout/
| stats count(*) as events by bin(5m)
```

## Investigate an AI workload

For a model server you operate, use its application logs to place queueing, inference and errors on the same timeline as pod events. For an agent on AgentCore, use the session identifier and the time window to find related Runtime logs and tool spans. A timestamp alone does not establish which tool call failed. [Self-managed AI](self-managed-ai.md) · [Standalone AgentCore](agentcore.md)
