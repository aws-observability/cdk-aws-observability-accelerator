# CloudWatch on EKS

<a id="single-cluster-aws-native-observability"></a>

## Architecture

![CloudWatch on managed nodes](../../images/architecture/single-new-eks-awsnative-observability.svg)

[View the CDK implementation](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/lib/single-new-eks-awsnative-observability-pattern/index.ts).

This example makes use of CloudWatch Container Insights to visualize and aggregate metrics.
Amazon CloudWatch Container Insights helps customers collect, aggregate, and summarize metrics and logs from containerized applications and microservices. Metrics data is collected as performance log events using the embedded metric format. These performance log events use a structured JSON schema that enables high-cardinality data to be ingested and stored at scale. From this data, CloudWatch creates aggregated metrics at the cluster, node, pod, task, and service level as CloudWatch metrics. The metrics that Container Insights collects are available in CloudWatch automatic dashboards.

By combining Container Insights and CloudWatch logs, we are able to provide a foundation for EKS (Amazon Elastic Kubernetes Service) Observability. Monitoring EKS for metrics has two categories:
the control plane and the Amazon EKS nodes (with Kubernetes objects).
The Amazon EKS control plane consists of control plane nodes that run the Kubernetes software,
such as etcd and the Kubernetes API server. To read more on the components of an Amazon EKS cluster,
please read the [service documentation](https://docs.aws.amazon.com/eks/latest/userguide/clusters.html).

## Objective

- Deploys one production grade Amazon EKS cluster.
- Enables Control Plane Logging.
- Amazon CloudWatch Observability EKS add-on
- Logs with [AWS for FluentBit](https://github.com/aws/aws-for-fluent-bit) and CloudWatch Logs
- Enables CloudWatch Container Insights.
- Installs Prometheus Node Exporter for infrastructure metrics.

## Prerequisites:

Ensure that you have installed the following tools on your machine.

1. [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
2. [kubectl](https://kubernetes.io/docs/tasks/tools/)
3. [Node.js 24 with npm](https://nodejs.org/en/download/)
4. GNU Make and the [accelerator checkout](../../getting-started.md#repo-setup)

## Deploying

1. Clone the accelerator and enter the checkout.

```sh
git clone https://github.com/aws-observability/cdk-aws-observability-accelerator.git
cd cdk-aws-observability-accelerator
```

2. Install the locked project dependencies, including the CDK CLI.

```bash
npm ci
```

3. Verify the project-local CLI with `npx cdk --version`.

4. From the checkout root, build the project and deploy the pattern.

```bash
make build
make pattern single-new-eks-awsnative-observability deploy
```

## Verify the resources

Run the `aws eks update-kubeconfig` command from your CDK outputs. To supply the same values yourself, set `CLUSTER_NAME`, `AWS_REGION` and `KUBECTL_ROLE_ARN` to the deployed cluster name, its Region and its kubectl role ARN.

```bash
aws eks update-kubeconfig --name "$CLUSTER_NAME" --region "$AWS_REGION" --role-arn "$KUBECTL_ROLE_ARN"
```

Let’s verify the resources created by steps above.

```bash
kubectl get nodes -o wide
```

Check that your expected nodes report `Ready`. The `VERSION` and `OS-IMAGE` columns show the kubelet and operating system actually running on each node.

List the namespaces created in your cluster.

```bash
kubectl get ns # Output shows all namespace
```

Output:

```console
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

Navigate to CloudWatch and go to "Container Insights".

View the Container Map:

![Container_Map](../images/container-map.png)

View the Resource List:

![Resource_List](../images/resource-list.png)

View the Performance Monitoring Dashboard:

![Perf_Dashboard](../images/perf-mon.png)

## Pod-to-pod network observability (optional)

To see which workloads exchange traffic, with bytes transferred, TCP retransmissions and timeouts per flow,
enable CloudWatch Network Flow Monitor with the `networkFlowMonitor` context option. It is off by default. See
[Pod-to-pod flows with Network Flow Monitor](single-new-eks-awsnative-network-flow-monitor.md).

## Onboard a service into CloudWatch Omni (optional)

To see one namespace of this cluster in an existing Amazon CloudWatch Omni space, with its service map, dependency,
metrics, logs and matching traces, follow [EKS service onboarding to CloudWatch Omni](./single-new-eks-awsnative-omni-onboarding.md).
It is off by default and enabled with the `omniOnboarding` context option.

## Viewing Logs

Refer to "Using CloudWatch Logs Insights to Query Logs in [Logging](../../logs.md).

## Enabling Application Signals for your services

Amazon CloudWatch Application Signals is a new integrated native APM experience
in AWS. CloudWatch Application Signals supports **Java** and **Python** applications
running on your Amazon EKS cluster.

If you haven't enabled Application Signals in this account yet, follow the console procedure in the [AWS documentation](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Application-Signals-Enable-EKS.html#CloudWatch-Application-Signals-Enable-EKS-Console).

Next, you have to update your Application to
`Configure application metrics and trace sampling`. For this, you must add an
annotation to a manifest YAML in your cluster. Adding this annotation
auto-instruments the application to send metrics, traces, and logs to
Application Signals. You have two options for the annotation:

1. **Annotate Workload** auto-instruments a single workload in the cluster.
    - Paste the below line into the PodTemplate section of the workload manifest.
    ```
    apiVersion: apps/v1
    kind: Deployment
    spec:
      template:
        metadata:
          # add this annotation under the pod template metadata of the services deployment YAML you want to monitor
          annotations:
            instrumentation.opentelemetry.io/inject-java: "true"
            instrumentation.opentelemetry.io/inject-python: "true"
    ...
    ```
    - In your terminal, enter `kubectl apply -f your_deployment_yaml` to apply the change.

2. **Annotate Namespace** auto-instruments all workloads deployed in the selected namespace.
    - Paste the below line into the metadata section of the namespace manifest.
    ```
    annotations: instrumentation.opentelemetry.io/inject-java: "true"
    apiVersion: apps/v1
    kind: Namespace
    metadata:
        name: <your_namespace>
        # add this annotation under metadata of the namespace manifest you want to monitor
        annotations:
          instrumentation.opentelemetry.io/inject-java: "true"
          instrumentation.opentelemetry.io/inject-python: "true"
    ...
    ```
    - In your terminal, enter `kubectl apply -f your_namespace_yaml` to apply the change.
    - In your terminal, enter a command to restart all pods in the namespace. An example command to restart deployment workloads is `kubectl rollout restart deployment -n namespace_name`

## Visualization of CloudWatch Application Signals data

After enabling your Application to pass metrics and traces by following
[the steps provided above](#enabling-application-signals-for-your-services),
open your Amazon CloudWatch console in the same region as your EKS cluster,
then from the left hand side choose `Application Signals -> Services` and you
will see the metrics shown on the sample dashboard below:

![APP_Signals_Services](../images/App-signals/app-signal-services.png)

![APP_Signals_Dependencies](../images/App-signals/app-signal-ops-deps.png)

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

The accelerator team deployed `otel` mode on this pattern in `us-east-1` on Kubernetes 1.35. The add-on resolved to `v8.0.1-eksbuild.1`, reached `ACTIVE` with the OTel configuration, and its agent, cluster scraper, kube-state-metrics and node exporter pods ran. The PromQL query and the rollback below haven't been run live yet.

### Prerequisites

- Version `v6.2.0-eksbuild.1` or later of the add-on for `otel` and `dual`. Version 8.0.0 or later adds the [OTLP endpoint, ServiceMonitor and PodMonitor scraping](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-custom-telemetry.html) and [OpenTelemetry filters](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-telemetry-filters.html), and turns them on by default.
- Kubernetes 1.28 or later on Linux EC2 nodes. The add-on runs DaemonSets, so Fargate pods aren't covered. The [AWS-native Fargate pattern](single-new-eks-awsnative-fargate-observability.md) uses an ADOT collector instead and doesn't change.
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
npx cdk --app "npx ts-node bin/single-new-eks-awsnative-observability.ts" deploy --all \
  -c cloudWatchInsightsMode=otel -c cloudWatchInsightsAddOnVersion=v8.0.1-eksbuild.1
```

The value must look like `v8.0.1-eksbuild.1`. A pin older than 6.2.0 fails synthesis in `otel` and `dual` modes. Before you move from a 6.x build to 7.0.0 or later, read [Upgrading OTel Container Insights to version 7.0.0](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/container-insights-eks-otel.html#container-insights-eks-otel-upgrade-v7), because the release changes some series and labels.

### Enable OTel Container Insights

Pass the mode on the command line:

```bash
make build
npx cdk --app "npx ts-node bin/single-new-eks-awsnative-observability.ts" deploy --all -c cloudWatchInsightsMode=otel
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

In every mode, the add-on's CloudWatch agent owns the Container Insights metrics and container logs. In OTel mode, it also scrapes the node exporter, kube-state-metrics and cAdvisor sources listed in [Metric sources and receivers](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/container-insights-eks-otel.html#container-insights-eks-otel-receivers). The add-on runs its own node exporter and kube-state-metrics in `amazon-cloudwatch`, alongside the copies that this pattern installs for other consumers. This pattern also installs the AWS X-Ray daemon add-on, which receives traces on port 2000.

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


## Teardown

You can teardown the whole CDK stack with the following command:

```bash
make pattern single-new-eks-awsnative-observability destroy
```