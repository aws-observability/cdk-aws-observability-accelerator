# Single Cluster AWS Native Observability

## Architecture

!!! note "Trace export"

    The ADOT collector exports traces to AWS X-Ray using its Kubernetes service account and the existing cluster's OIDC provider.

![CloudWatch on an imported EKS cluster](../../images/architecture/existing-eks-awsnative-observability.svg)

[View the CDK implementation](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/lib/existing-eks-awsnative-observability-pattern/index.ts).

This example makes use of CloudWatch, as a metric and log aggregation layer. The CloudWatch agent collects infrastructure metrics. The stack also configures an ADOT collector for traces. Fluent Bit is used to export the logs to CloudWatch Logs.


## Objective

This pattern aims to add Observability on top of an existing EKS cluster, with AWS services.

## Prerequisites:

Ensure that you have installed the following tools on your machine:

1. [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/install-cliv2.html)
2. [kubectl](https://kubernetes.io/docs/tasks/tools/)
3. [Node.js 24 with npm](https://nodejs.org/en/download/)
4. GNU Make and the [accelerator checkout](../../getting-started.md#repo-setup)

You will also need:

1. Either an existing EKS cluster, or you can setup a new one with  [Single New EKS Cluster Observability Accelerator](../single-new-eks-observability-accelerators/single-new-eks-cluster.md)
2. An OpenID Connect (OIDC) provider, associated to the above EKS cluster (Note: Single EKS Cluster Pattern takes care of that for you)

## Deploying

!!! note "Control plane logs"
    This pattern imports your cluster. [Check which control plane log types its owner enabled](../../logs.md#inspect-the-control-plane) before looking for events in CloudWatch.


1. Edit `~/.cdk.json` by setting the name of your existing cluster:

```json
    "context": {
        ...
        "existing.cluster.name": "...",
        ...
    }
```

2. Edit `~/.cdk.json` by setting the kubectl role name; if you used Single New EKS Cluster Observability Accelerator to setup your cluster, the kubectl role name would be provided by the output of the deployment, on your command-line interface (CLI):

```json
    "context": {
        ...
        "existing.kubectl.rolename":"...",
        ...
    }
```

3. From the checkout root, build the project and deploy the pattern.

```bash
make build
make pattern existing-eks-awsnative-observability deploy
```

## Verify the resources

Run the `aws eks update-kubeconfig` command from your CDK outputs. To supply the same values yourself, set `CLUSTER_NAME`, `AWS_REGION` and `KUBECTL_ROLE_ARN` to the deployed cluster name, its Region and its kubectl role ARN.
```
aws eks update-kubeconfig --name "$CLUSTER_NAME" --region "$AWS_REGION" --role-arn "$KUBECTL_ROLE_ARN"
```
Let’s verify the resources created by steps above.

```
kubectl get nodes -o wide
```

Check that your expected nodes report `Ready`. The `VERSION` and `OS-IMAGE` columns show the kubelet and operating system actually running on each node.

List the namespaces created in your cluster.
```
kubectl get ns # Output shows all namespace
```

Output:
```
NAME                       STATUS   AGE
amazon-cloudwatch          Active   5h36m
cert-manager               Active   5h36m
default                    Active   5h46m
kube-node-lease            Active   5h46m
kube-public                Active   5h46m
kube-system                Active   5h46m
prometheus-node-exporter   Active   5h36m
```

## Visualization
- Navigate to CloudWatch > Insights > Container Insights and select cluster, select `single-new-eks-cluster` if you created cluster with pattern mentioned from above guide, otherwise select relevant cluster.
- Now select `amazon-metrics` namepsace
![Container Insights - Namespace](../images/awsnative-container-insights-1.png)
- On a same view, select 'EKS Pods', which provides insights overview of all the pods as shown below
![Container Insights - EKS Pods](../images/awsnative-container-insights-2.png)

- Refer to "Using CloudWatch Logs Insights to Query Logs in [Logging](../../logs.md).

## OpenTelemetry Container Insights (opt-in)

By default, this pattern installs the `amazon-cloudwatch-observability` EKS add-on with an empty configuration. That publishes Enhanced Container Insights (Classic). You can switch the same add-on to [OTel Container Insights](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/container-insights-eks-otel.html). OTel Container Insights sends metrics such as `container_cpu_usage_seconds_total` under their original names, and you query them with PromQL in CloudWatch.

```mermaid
flowchart LR
%% accelerator-map
accTitle: CloudWatch Container Insights routes for the AWS-native patterns
accDescr: The classic default sends performance log events to CloudWatch Container Insights, and the opt-in OTel route sends OpenTelemetry metrics that you query with CloudWatch PromQL.
  subgraph route_classic["Classic (default)"]
    eks_c0["Amazon EKS nodes"] -->|CloudWatch agent sends performance log events| cw_c1["Amazon CloudWatch Container Insights"]
  end
  subgraph route_otel["OTel (cloudWatchInsightsMode=otel)"]
    eks_o0["Amazon EKS nodes"] -->|CloudWatch agent sends OTLP metrics| cw_o1["Amazon CloudWatch PromQL"]
  end
```

The CDK context key `cloudWatchInsightsMode` selects the add-on configuration:

| Value | Add-on `configurationValues` | Use it for |
| --- | --- | --- |
| `classic` (default) | `{}` | The existing behavior. |
| `otel` | `{"containerInsights":{"enabled":false},"otelContainerInsights":{"enabled":true}}` | OTel Container Insights only. |
| `dual` | `{"containerInsights":{"enabled":true},"otelContainerInsights":{"enabled":true}}` | A short migration window that publishes both. |

Any other value stops synthesis with an error that lists the valid values.

This pattern creates the `amazon-cloudwatch-observability` add-on on the imported cluster. If the cluster already has the add-on, for example because you enabled Container Insights from the console, EKS can't create a second one and the deployment fails. Before you deploy, check for an existing add-on:

```bash
aws eks describe-addon --cluster-name <cluster-name> --addon-name amazon-cloudwatch-observability \
  --query 'addon.{version:addonVersion,config:configurationValues}'
```

If the command returns an add-on, the stack and the existing add-on can't both own it. Record the existing `configurationValues`, remove the add-on (`aws eks delete-addon`), and then deploy this pattern with the mode that you want. If you'd rather keep managing the add-on outside CDK, use this pattern only on clusters without it and change the existing add-on with `aws eks update-addon`, as shown in [Dual publishing and migration](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/container-insights-eks-otel.html#container-insights-eks-otel-dual-publishing). The accelerator tests the synthesized add-on for imported clusters, but the accelerator team hasn't deployed OTel mode on an imported cluster yet.

### Prerequisites

- Version `v6.2.0-eksbuild.1` or later of the add-on for `otel` and `dual`. Version 8.0.0 or later adds the [OTLP endpoint, ServiceMonitor and PodMonitor scraping](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-custom-telemetry.html) and [OpenTelemetry filters](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-telemetry-filters.html), and turns them on by default.
- Kubernetes 1.28 or later on Linux EC2 nodes. The add-on runs DaemonSets, so Fargate pods aren't covered. The [AWS-native Fargate pattern](../single-new-eks-observability-accelerators/single-new-eks-awsnative-fargate-observability.md) uses an ADOT collector instead and doesn't change.
- An AWS Region that supports OTLP metrics ingestion and PromQL querying. See [Supported AWS Regions](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-PromQL.html#CloudWatch-PromQL-Regions).
- Outbound HTTPS (port 443) from the nodes to the CloudWatch endpoints, either through a NAT gateway or through VPC endpoints whose policies allow the agent's actions.
- No extra IAM setup. The pattern already gives the `cloudwatch-agent` service account in `amazon-cloudwatch` an IAM role (IRSA) with `CloudWatchAgentServerPolicy` and `AWSXrayWriteOnlyAccess`. To run PromQL queries, your own principal needs `cloudwatch:GetMetricData` and `cloudwatch:ListMetrics`.

### Choose the add-on version

The pattern leaves the add-on version at `auto`. During synthesis, EKS Blueprints asks EKS for the default add-on version for your Kubernetes version. Without EKS credentials, it falls back to a built-in version map that predates 6.2.0. In `otel` and `dual` modes, synthesis fails with an error if the selected version is older than 6.2.0. To pin a version, list the builds for your Region and Kubernetes version and set `cloudWatchInsightsAddOnVersion`:

```bash
aws eks describe-addon-versions --addon-name amazon-cloudwatch-observability --kubernetes-version 1.35 \
  --query 'addons[].addonVersions[].{version:addonVersion,default:compatibilities[0].defaultVersion}' --output table
```

```bash
npx cdk --app "npx ts-node bin/existing-eks-awsnative-observability.ts" deploy --all \
  -c cloudWatchInsightsMode=otel -c cloudWatchInsightsAddOnVersion=v8.0.1-eksbuild.1
```

The value must look like `v8.0.1-eksbuild.1`. A pin older than 6.2.0 fails synthesis in `otel` and `dual` modes. Before you move from a 6.x build to 7.0.0 or later, read [Upgrading OTel Container Insights to version 7.0.0](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/container-insights-eks-otel.html#container-insights-eks-otel-upgrade-v7), because the release changes some series and labels.

### Enable OTel Container Insights

Pass the mode on the command line:

```bash
make build
npx cdk --app "npx ts-node bin/existing-eks-awsnative-observability.ts" deploy --all -c cloudWatchInsightsMode=otel
```

You can also set the mode in the `context` block of `cdk.json`, as `"cloudWatchInsightsMode": "otel"`. The `make pattern ... deploy` target doesn't forward `-c` options.

### Verify

1. Check that the add-on is `ACTIVE` and has the OTel configuration:

    ```bash
    aws eks describe-addon --cluster-name <cluster-name> --addon-name amazon-cloudwatch-observability \
      --query 'addon.{status:status,version:addonVersion,config:configurationValues}'
    ```

    The `config` field shows `{"containerInsights":{"enabled":false},"otelContainerInsights":{"enabled":true}}`.

2. Check that the agent pods are running:

    ```bash
    kubectl get pods -n amazon-cloudwatch -l app.kubernetes.io/name=cloudwatch-agent
    ```

3. Start a small workload that uses CPU:

    ```bash
    kubectl create namespace coa-otel-demo
    kubectl create deployment cpu-demo -n coa-otel-demo --image=public.ecr.aws/docker/library/busybox:1.36 \
      -- sh -c 'while true; do :; done'
    kubectl set resources deployment cpu-demo -n coa-otel-demo --limits=cpu=100m --requests=cpu=50m
    ```

4. After 3 to 5 minutes, open the CloudWatch console, choose **Query Studio**, select PromQL, and run the following query. Replace `<cluster-name>` with your cluster name:

    ```
    sum by (pod) (rate({"container_cpu_usage_seconds_total",
      "@resource.k8s.cluster.name"="<cluster-name>", namespace="coa-otel-demo", container!=""}[5m]))
    ```

    Expect one series for the `cpu-demo` pod, near 0.1 CPU seconds per second because of the limit. CloudWatch PromQL addresses OpenTelemetry resource attributes with the `@resource.` prefix, and the cAdvisor labels `pod`, `namespace` and `container` without one. For more information, see [PromQL querying](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-PromQL-Querying.html) and [Telemetry enrichment](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-standard-telemetry-attributes.html). On 6.x builds, `container!=""` also leaves out the pod-level series that 7.0.0 stopped sending.

5. When you're done, remove the workload with `kubectl delete namespace coa-otel-demo`.

### Migrate with a time-bounded dual publish

1. Deploy with `-c cloudWatchInsightsMode=dual`. Both pipelines publish, so the existing Container Insights dashboards and alarms keep working.
2. During a fixed window, such as one to two weeks, rebuild the queries, dashboards and alarms that you need in PromQL. Compare them with the classic views.
3. Deploy with `-c cloudWatchInsightsMode=otel` to turn off the classic pipeline.

During the window, you pay for both pipelines: the classic performance log events and the OTel metrics. Keep the window short. On 8.0.0 or later, you can lower OTel volume with [OpenTelemetry filters](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-telemetry-filters.html) for namespaces, metric names and labels. See [Optimizing costs](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-cost-controls.html) and [Amazon CloudWatch Pricing](https://aws.amazon.com/cloudwatch/pricing/).

To roll back, deploy with `-c cloudWatchInsightsMode=classic`, or remove the key. The stack sets the add-on's configuration back to `{}`, which is the classic default, and `describe-addon` then shows `"configurationValues": "{}"`. OTel metrics that were already sent stay in CloudWatch until they age out. Classic dashboards and alarms receive data again after the agent pods restart with the classic configuration.

### Signal ownership

In every mode, the add-on's CloudWatch agent owns the Container Insights metrics and container logs. In OTel mode, it also scrapes the node exporter, kube-state-metrics and cAdvisor sources listed in [Metric sources and receivers](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/container-insights-eks-otel.html#container-insights-eks-otel-receivers). The add-on runs its own node exporter and kube-state-metrics in `amazon-cloudwatch`, alongside the copies that this pattern installs for other consumers. This pattern also installs the ADOT add-on and an `otel-collector-xray` collector, which own traces in every mode.

If you add Amazon Managed Service for Prometheus collectors or ADOT collectors to this cluster, for example from the mixed or open-source patterns, decide which collector owns each signal:

- Prometheus metrics that ADOT writes to Amazon Managed Service for Prometheus stay with ADOT. On 8.0.0 or later, the CloudWatch agent also scrapes `ServiceMonitor` and `PodMonitor` targets by default. Scrape each target with one collector, or use `otelFilters` to drop the duplicates.
- On 8.0.0 or later, the agent serves OTLP on host ports 4317 and 4318 on each node. An ADOT DaemonSet that uses the same host ports conflicts with it. Point applications at one OTLP endpoint, or move the agent ports as described in [OTLP ingestion](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-otlp-endpoint.html).
- Send traces through one path, either the agent's OTLP endpoint to X-Ray or an ADOT X-Ray collector, so that spans aren't duplicated.

### Troubleshooting

- **`needs amazon-cloudwatch-observability 6.2.0 or later` during synthesis**: synthesize with EKS credentials so that `auto` resolves to a current build, or set `cloudWatchInsightsAddOnVersion`.
- **Add-on `CREATE_FAILED` or `DEGRADED`**: run `aws eks describe-addon ... --query addon.health`. See [Troubleshooting](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/container-insights-eks-otel-quickstart.html#container-insights-eks-otel-quickstart-troubleshoot).
- **A `cloudwatch-agent` pod stays `Pending`**: another pod on the node holds a host port that the agent needs, such as 4317 or 4318. Check with `kubectl describe pod -n amazon-cloudwatch <pod>`.
- **No PromQL results**: wait 5 minutes, check that the Region supports PromQL, and check the agent logs with `kubectl logs -n amazon-cloudwatch -l app.kubernetes.io/name=cloudwatch-agent --tail=100`.

### Clean up OTel telemetry

The teardown below removes the add-on with the stack. The log groups that the agent created under `/aws/containerinsights/<cluster-name>/` stay in your account. To stop paying for their storage, delete them in the CloudWatch console or with `aws logs delete-log-group`.

## Onboard a service into CloudWatch Omni (optional)

The `omniOnboarding` context option also works on an existing cluster. See
[Onboard an EKS service into an existing CloudWatch Omni space](../single-new-eks-observability-accelerators/single-new-eks-awsnative-omni-onboarding.md).

## Teardown

You can teardown the whole CDK stack with the following command:

```bash
make pattern existing-eks-awsnative-observability destroy
```

If you setup your cluster with Single New EKS Cluster Observability Accelerator, you also need to run:

```bash
make pattern single-new-eks-cluster destroy
```
