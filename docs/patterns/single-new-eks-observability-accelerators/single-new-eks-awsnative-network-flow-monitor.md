---
title: "Pod-to-pod flows with Network Flow Monitor"
description: "Turn on Network Flow Monitor in the AWS-native pattern and find pod-to-pod flows, retransmissions and timeouts."
advisor_base: "single-new-eks-awsnative-observability"
advisor_context: '{"networkFlowMonitor":{"enabled":true}}'
---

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

![Pod-to-pod flows in Network Flow Monitor](../../images/architecture/single-new-eks-awsnative-network-flow-monitor.svg)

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

## Prerequisites

- **Compute.** The AWS-native pattern runs Linux (Amazon Linux 2023) EC2 managed nodes, which is what this
  feature is built and tested for. The agent is a DaemonSet, so it does not run on AWS Fargate. Pods must use
  their own network namespace (not `hostNetwork: true`) for flows to be enriched with pod metadata.
- **Kubernetes.** The agent needs Kubernetes 1.25 or later. EKS Container Network Observability needs agent
  add-on 1.1.0 or later. The stack rejects older pinned versions, and with the default `auto` version it
  resolves the EKS default version for the cluster (for example `v1.1.9-eksbuild.3` on Kubernetes 1.35 in
  us-east-1 and us-west-2 in December 2026).
- **Regions.** Network Flow Monitor is available in ap-south-1, ap-northeast-3, ap-northeast-2, ap-southeast-1,
  ap-southeast-2, ap-northeast-1, ca-central-1, eu-central-1, eu-west-1, eu-west-2, eu-west-3, eu-north-1,
  sa-east-1, us-east-1, us-east-2, us-west-1 and us-west-2. See
  [Supported AWS Regions for Network Flow Monitor](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-NetworkFlowMonitor-Regions.html).
- **Scope.** An account can have **one** Network Flow Monitor scope per Region (not adjustable). Check for an
  existing scope before you deploy:

    ```bash
    aws networkflowmonitor list-scopes --region <region>
    ```

    If this returns a scope, pass its `scopeArn` (see below). Otherwise the stack creates one.
- **IAM for the agent.** Created by the stack: a role trusted by `pods.eks.amazonaws.com` with
  `CloudWatchNetworkFlowMonitorAgentPublishPolicy`.
- **IAM for you.** To view the service map, flow table and query results you need `networkflowmonitor:ListScopes`,
  `ListMonitors`, `GetScope`, `GetMonitor`, `StartQueryMonitorTopContributors`, `StopQueryMonitorTopContributors`,
  `GetQueryStatusMonitorTopContributors` and `GetQueryResultsMonitorTopContributors`. The deploying role also
  needs `CreateScope`, `CreateMonitor` and `TagResource`, plus the delete actions for teardown.
- At least **two nodes** if you want to run the cross-node traffic fixture below. The pattern's default node
  group has one node; add `-c eks.default.min-size=2 -c eks.default.desired-size=2` to the deploy command.

## Enable and deploy

Set the `networkFlowMonitor` context object in `cdk.json`:

```json
"networkFlowMonitor": {
  "enabled": true,
  "scopeArn": "arn:aws:networkflowmonitor:us-east-1:111122223333:scope/<scope id>",
  "addOnVersion": "v1.1.9-eksbuild.3",
  "monitorName": "my-cluster-monitor"
}
```

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `false` | Install the agent and create the monitor (and scope). |
| `scopeArn` | none | Existing scope to reuse. When set, the stack creates no scope and never deletes it. |
| `addOnVersion` | `auto` | Pinned `aws-network-flow-monitoring-agent` version; must be 1.1.0 or later. |
| `monitorName` | `<cluster name>-monitor` | Monitor name; must be unique in the account and Region. |

Or pass it on the command line (CDK passes `-c` values as strings; the stack parses the JSON):

```bash
make build
npx cdk --app "npx ts-node bin/single-new-eks-awsnative-observability.ts" deploy \
  -c 'networkFlowMonitor={"enabled":true}' \
  -c eks.default.min-size=2 -c eks.default.desired-size=2
```

## Verify

### 1. The agent, Pod Identity association, scope and monitor

```bash
CLUSTER=<cluster name from the CDK output>
aws eks describe-addon --cluster-name $CLUSTER --addon-name aws-network-flow-monitoring-agent \
  --query 'addon.{version:addonVersion,status:status}'
aws eks list-pod-identity-associations --cluster-name $CLUSTER --namespace amazon-network-flow-monitor
kubectl get pods -n amazon-network-flow-monitor -o wide
aws networkflowmonitor list-scopes
aws networkflowmonitor get-monitor --monitor-name $CLUSTER-monitor
```

Expect the add-on `status` to be `ACTIVE` with a version of 1.1.0 or later, one association for
`aws-network-flow-monitor-agent-service-account`, one `Running` agent pod per node, a scope with
`status` `SUCCEEDED`, and a monitor with `monitorStatus` `ACTIVE` whose `localResources` contain the cluster ARN.

### 2. Send bounded traffic between two pods on different nodes

The repository ships a fixture: an iperf3 server Deployment and an iperf3 client Job, labelled
`app.kubernetes.io/name: iperf3-server` and `iperf3-client`, kept on different nodes by pod anti-affinity. The
client sends TCP traffic for 60 seconds at no more than 20 Mbit/s (about 150 MB).

```bash
kubectl apply -f lib/common/resources/network-flow-monitor/traffic-fixture.yaml
kubectl -n nfm-traffic rollout status deploy/iperf3-server
kubectl -n nfm-traffic wait --for=condition=complete job/iperf3-client --timeout=300s
kubectl -n nfm-traffic get pods -o wide
kubectl -n nfm-traffic logs job/iperf3-client | tail -4
```

The two pods show different `NODE` values, and the client summary shows the bytes sent and received and the
`Retr` (TCP retransmit) count. If the first client pod starts before the server listens it fails with
`Connection refused`, and the Job retries it (up to two retries). A local run on a three-node kind cluster
(no AWS) printed:

```console
NAME                            APP             NODE              PHASE
iperf3-client-vnspb             iperf3-client   coa-217-worker2   Succeeded
iperf3-server-84c655c77-mcjkk   iperf3-server   coa-217-worker    Running

[ ID] Interval           Transfer     Bitrate         Retr
[  4]   0.00-60.00  sec   143 MBytes  20.0 Mbits/sec    0            sender
[  4]   0.00-60.00  sec   143 MBytes  20.0 Mbits/sec                  receiver
```

### 3. Find the flow in the EKS console

Open the Amazon EKS console, choose the cluster, then **Cluster monitoring** and the **Network** tab. The
**service map** shows `iperf3-client` connected to `iperf3-server` with RT (retransmissions), RTO (retransmission
timeouts) and DT (data transferred). In the **flow table**, choose **Cluster view** for east-west flows. Flows
between pods in the same Availability Zone are classified as intra-AZ, and between zones as inter-AZ. The
console reads the last 1 to 2 hours of the top 500 flows per category, and the agent reports every 30 seconds,
so allow a few minutes after the Job completes.

### 4. Or query the Network Flow Monitor API

```bash
MONITOR=$CLUSTER-monitor
QUERY=$(aws networkflowmonitor start-query-monitor-top-contributors --monitor-name $MONITOR \
  --start-time $(date -u -d '-60 min' +%FT%TZ) --end-time $(date -u +%FT%TZ) \
  --metric-name DATA_TRANSFERRED --destination-category INTRA_AZ --query queryId --output text)
aws networkflowmonitor get-query-status-monitor-top-contributors --monitor-name $MONITOR --query-id $QUERY
aws networkflowmonitor get-query-results-monitor-top-contributors --monitor-name $MONITOR --query-id $QUERY \
  --query 'topContributors[].{value:value,k8s:kubernetesMetadata}'
```

Wait until the status is `SUCCEEDED` before you read results. Each row's `kubernetesMetadata` has
`localPodName`, `localPodNamespace`, `remotePodName` and `remotePodNamespace`; look for the `iperf3-` pods in
`nfm-traffic` and a positive `value`. If the two nodes are in different zones, repeat with
`--destination-category INTER_AZ`.

In a live run in us-west-2 (December 2026), with the nodes in `usw2-az1` and `usw2-az2`, the `INTER_AZ`
`DATA_TRANSFERRED` query returned the fixture flow in both directions. 150,078,348 bytes is the 143 MBytes
that iperf3 reported:

```console
usw2-az2 -> usw2-az1 port 5201 value 150078348 {"localPodName": "iperf3-client-skfs4", "localPodNamespace": "nfm-traffic", "remoteServiceName": "iperf3-server", "remotePodName": "iperf3-server-84c878cbd7-6chbs", "remotePodNamespace": "nfm-traffic", ...}
usw2-az1 -> usw2-az2 port 0 value 150078346 {"localServiceName": "iperf3-server", "localPodName": "iperf3-server-84c878cbd7-6chbs", "remotePodName": "iperf3-client-skfs4", ...}
```

Data took about 10 minutes to appear. Traffic sent in the first minutes after a new scope and monitor were
created did not show up, so the Job was run again (`kubectl -n nfm-traffic delete job iperf3-client` and then
apply the fixture again).

### Where to read retransmissions and timeouts

Use `--metric-name RETRANSMISSIONS` or `--metric-name TIMEOUTS` in the same query, or read the RT and RTO
columns in the service map and flow table. Healthy traffic inside a VPC often has **zero** retransmissions and
timeouts. Zero is a valid result. In the live run above, iperf3 reported `Retr 0`, and the `RETRANSMISSIONS`
and `TIMEOUTS` queries returned no rows while `DATA_TRANSFERRED` listed the flow.

Remove the fixture when you are done:

```bash
kubectl delete -f lib/common/resources/network-flow-monitor/traffic-fixture.yaml
```

## Cost and scope ownership

[Network Flow Monitor pricing](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-NetworkFlowMonitor.pricing.html)
has two components: **resources monitored** (agents installed and actively sending data, so one per node) and
**CloudWatch metrics vended**. Any dashboards, alarms or extra metrics you create are billed at standard
CloudWatch prices. See Network Monitoring on the [CloudWatch pricing page](https://aws.amazon.com/cloudwatch/pricing/)
for the current rates. The fixture's traffic stays inside the VPC; cross-AZ traffic between nodes is billed as
regional data transfer.

The scope is an account-level resource, and an account can have only one per Region:

- **Stack-created scope.** If you do not set `scopeArn`, this stack creates and owns the scope.
  `cdk destroy` deletes it. Any other monitors in the account and Region use the same scope, so if other teams
  start to use Network Flow Monitor, move the scope out of this stack: deploy them with its ARN as `scopeArn`,
  or create the scope outside any cluster stack.
- **Supplied scope.** With `scopeArn` set, the stack only references the scope. It does not create, update
  or delete it.

## Teardown

```bash
kubectl delete -f lib/common/resources/network-flow-monitor/traffic-fixture.yaml
make pattern single-new-eks-awsnative-observability destroy
```

CloudFormation deletes the cluster monitor first. It then deletes the agent add-on, its Pod Identity
association, its IAM role and the `amazon-network-flow-monitor` namespace, and a stack-created scope. A supplied
scope stays.
To check:

```bash
aws networkflowmonitor list-monitors   # the <cluster name>-monitor entry is gone
aws networkflowmonitor list-scopes     # a supplied scope is still listed
```

To turn the feature off without destroying the cluster, set `"enabled": false` and deploy again; the same
resources are removed.

## Optional follow-up: EKS-enriched VPC Flow Logs

Network Flow Monitor keeps a rolling window of top flows. For **historical** queries per pod, VPC Flow Logs can add
Amazon EKS metadata to each record (version 12 fields), for pods on EC2 instances (EKS Auto Mode, managed node
groups and self-managed nodes) that use the Amazon VPC CNI plugin. This stack does **not** create a flow log; it
is a manual follow-up and has not been verified by this accelerator.

The fields include `eks-cluster-arn`, `eks-pod-namespace`, `eks-pod-name`, `eks-pod-uid`, `eks-node-name`,
`eks-label-app-kubernetes-io-name` and `eks-label-1` to `eks-label-4`. For egress traffic they describe the pod
whose address is in `pkt-srcaddr`; for ingress traffic, the pod in `pkt-dstaddr`. When the address is not a
pod, the value is `-`. See [Flow log records](https://docs.aws.amazon.com/vpc/latest/userguide/flow-log-records.html).

```bash
VPC_ID=<the cluster VPC ID>
aws logs create-log-group --log-group-name /coa/eks-flow-logs
aws logs put-retention-policy --log-group-name /coa/eks-flow-logs --retention-in-days 7
aws ec2 create-flow-logs --resource-type VPC --resource-ids $VPC_ID --traffic-type ALL \
  --log-destination-type cloud-watch-logs --log-group-name /coa/eks-flow-logs \
  --deliver-logs-permission-arn <IAM role that VPC Flow Logs can assume to write to CloudWatch Logs> \
  --max-aggregation-interval 60 \
  --log-format '${version} ${interface-id} ${pkt-srcaddr} ${pkt-dstaddr} ${dstport} ${protocol} ${bytes} ${action} ${flow-direction} ${eks-cluster-arn} ${eks-pod-namespace} ${eks-pod-name}'
```

- **Permissions.** The principal that creates the flow log needs `ec2:CreateFlowLogs` and `iam:PassRole` for the
  delivery role, and permission to call `eks:ListClusters` to include the EKS fields. The delivery role needs
  the CloudWatch Logs permissions described in
  [Publish flow logs to CloudWatch Logs](https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-cwl.html).
- **Known flow.** After running the traffic fixture, query the log group with CloudWatch Logs Insights and
  filter on `nfm-traffic` and the `iperf3-` pod names; delivery to CloudWatch Logs typically takes about
  5 minutes.
- **Volume and cost.** A VPC-wide `ALL` flow log with a 1-minute aggregation interval records every flow on
  every network interface. The EKS metadata costs nothing extra, but standard VPC Flow Logs delivery and
  CloudWatch Logs ingestion and storage charges apply. Keep the retention short, or log only the node subnets.
- **Cleanup.** Delete the flow log (`aws ec2 delete-flow-logs --flow-log-ids <id>`) and then the log group.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Synthesis fails with `must be 1.1.0 or later` | Remove `addOnVersion` or pin a 1.1.x or later build from `aws eks describe-addon-versions --addon-name aws-network-flow-monitoring-agent`. |
| The `NetworkFlowMonitorScope` resource fails to create | The account already has its one scope in this Region. Run `aws networkflowmonitor list-scopes` and deploy with that `scopeArn`. |
| Agent pods are not `Running` | `kubectl -n amazon-network-flow-monitor describe pods`, and confirm the Pod Identity association and the `eks-pod-identity-agent` add-on are `ACTIVE`. |
| No `iperf3-` rows in query results | Wait about 10 minutes after the Job completes, widen `--start-time`, and try `INTER_AZ`. Confirm the monitor is `ACTIVE` and the agent logs show `HTTP request complete` with `status` 200. On a newly created scope, run the Job again. |
| Rows have no pod names | The pods must not use `hostNetwork: true`. |
| The client Job does not schedule | The anti-affinity rule needs two schedulable Linux nodes. |
