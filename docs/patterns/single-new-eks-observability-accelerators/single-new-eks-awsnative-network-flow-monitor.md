# Pod-to-pod network observability with CloudWatch Network Flow Monitor

This optional feature of the [AWS-native pattern](single-new-eks-awsnative-observability.md) turns on
[Amazon EKS Container Network Observability](https://docs.aws.amazon.com/eks/latest/userguide/network-observability.html),
which is powered by Amazon CloudWatch Network Flow Monitor. It is off by default.

## Objective

When it is on, you can see which two Kubernetes workloads are exchanging traffic, and the data transferred,
TCP retransmissions and TCP retransmission timeouts for each flow. These appear in the EKS console service map
and flow table, and in the Network Flow Monitor API.

The stack adds:

- The `aws-network-flow-monitoring-agent` EKS add-on (version 1.1.0 or later). It runs as a DaemonSet in the
  `amazon-network-flow-monitor` namespace.
- The `eks-pod-identity-agent` EKS add-on, and an EKS Pod Identity association that gives the
  `aws-network-flow-monitor-agent-service-account` service account an IAM role with the AWS managed policy
  `CloudWatchNetworkFlowMonitorAgentPublishPolicy` (`networkflowmonitor:Publish` only).
- An `AWS::NetworkFlowMonitor::Scope` for the account and Region, unless you supply an existing scope ARN.
- An `AWS::NetworkFlowMonitor::Monitor` named `<cluster name>-monitor`. Its local resource is the cluster
  (`AWS::EKS::Cluster`) and its remote resource is the cluster's Region (`AWS::Region`).

## Architecture

```mermaid
flowchart LR
%% accelerator-map
accTitle: Network Flow Monitor on the AWS-native EKS pattern
accDescr: The Network Flow Monitor agent on each EKS node publishes pod flow metrics to a cluster monitor that the EKS console and API read.
  subgraph route_a["Pod flows to Network Flow Monitor"]
    eks_a0["Amazon EKS pods on Linux EC2 nodes"] -->|observed by| eks_a1["Network Flow Monitor agent add-on"] -->|publishes with Pod Identity| cw_a2["CloudWatch Network Flow Monitor"]
  end
  subgraph route_b["Monitor to console and API"]
    cw_b0["Network Flow Monitor scope and cluster monitor"] -->|top contributors| eks_b1["Amazon EKS console service map and flow table"]
  end
```
