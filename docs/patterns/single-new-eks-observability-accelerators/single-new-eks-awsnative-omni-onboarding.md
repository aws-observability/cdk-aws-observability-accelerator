# Onboard an EKS service into an existing CloudWatch Omni space

## Objective

Take one Kubernetes namespace from an AWS-native accelerator cluster into an existing
[Amazon CloudWatch Omni](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/cloudwatch-omni.html) space,
then find the service, its dependency, a fresh metric, a log line and the matching trace in Omni.

The walkthrough is opt-in. It adds an `omniOnboarding` option to the
[AWS-native pattern](./single-new-eks-awsnative-observability.md) and the
[existing-cluster AWS-native pattern](../existing-eks-observability-accelerators/existing-eks-awsnative-observability.md).
When the option is absent or `enabled` is false, both patterns synthesize exactly as before.

When enabled, the accelerator:

- pins the `amazon-cloudwatch-observability` add-on to a 8.0.0 or later build, which serves the
  [OTLP endpoint](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-otlp-endpoint.html)
  that Omni's [EKS application path](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-application-telemetry.html#omni-send-application-telemetry-amazon-eks) uses;
- excludes the sample namespace from Application Signals Auto monitor, so the OpenTelemetry SDK configured below is the
  only instrumentation in that namespace;
- deploys a two-service sample in one namespace: `omni-frontend` calls `omni-backend` over HTTP, and a bounded
  traffic generator calls the frontend.

## Architecture

```mermaid
flowchart LR
%% accelerator-map
accTitle: Omni onboarding for one EKS namespace
accDescr: Two instrumented services in one namespace send OTLP to the CloudWatch agent, which delivers traces, metrics and logs to CloudWatch, where an existing Omni space reads them.
  subgraph route_a["Requests in the sample namespace"]
    traffic_a0["omni-traffic CronJob"] -->|HTTP GET /| eks_a1["Amazon EKS omni-frontend"] -->|HTTP GET /api/item| eks_a2["Amazon EKS omni-backend"]
  end
  subgraph route_b["Telemetry"]
    eks_b0["Amazon EKS sample pods (OpenTelemetry SDK)"] -->|OTLP HTTP :4318| eks_b1["Amazon EKS CloudWatch agent DaemonSet"] -->|traces, metrics, logs| cw_b2["Amazon CloudWatch Transaction Search, PromQL metrics, Logs"]
  end
  subgraph route_c["Analysis"]
    cw_c0["Amazon CloudWatch Dataset"] -->|read by| cw_c1["Amazon CloudWatch Omni space"]
  end
```

| Signal | Leaves the pod as | Lands in | Find it in Omni with |
| --- | --- | --- | --- |
| Traces | OTLP spans: frontend `SERVER` + `CLIENT`, backend `SERVER`, one trace ID | X-Ray / Transaction Search (`aws/spans`) | Application map, Traces, `"traces.default"` |
| Metrics | OTLP counter `omni_sample.requests`, HTTP server and client duration histograms | CloudWatch OTel metrics, plus span metrics computed by the agent | PromQL |
| Logs | OTLP log records with `traceId` and `spanId` | `/aws/cwagent/<cluster>/otlp`, stream `<namespace>/<service.namespace>/<service.name>` | `"logs.default"`, **Show logs for this trace** |

### Who configures what

| Owner | Configures | Done by this accelerator? |
| --- | --- | --- |
| Omni space owner (administrator) | Omni domain, space in the source account and Region, CloudWatch Dataset integration, OTel span ingestion (Transaction Search), OTel metrics enrichment, IAM Identity Center sign-in, space access | **No.** CDK never creates, changes or deletes them. |
| Cluster operator (CDK) | Add-on version and OTLP endpoint, agent IAM role (`CloudWatchAgentServerPolicy`, `AWSXrayWriteOnlyAccess`), Auto monitor exclusion, sample namespace and workloads | Yes, when `omniOnboarding.enabled` is true. |
| Service owner | `service.name`, `service.namespace`, `deployment.environment.name`, OTLP exporter settings, instrumented outbound calls | Set by the sample; copy them into your own service. |

A space reads telemetry from the account and Region that host it
([Omni concepts](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/cloudwatch-omni.html#cloudwatch-omni-how-omni-is-organized)),
so deploy the stack into the space's account and Region. This walkthrough is single-account; cross-account
centralization is out of scope.

