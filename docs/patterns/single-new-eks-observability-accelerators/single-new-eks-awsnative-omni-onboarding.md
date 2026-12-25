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

## Prerequisites

**From the space owner**

1. An Omni space in the account and Region you deploy to, created on the
   [CloudWatch Omni setup page](https://setup.cloudwatch-omni.global.app.aws/)
   ([single-account setup](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-set-up-omni-for-a-single-account.html)).
   Setup turns on the Dataset integration and OTel span ingestion (Transaction Search) for that account and Region.
2. Transaction Search enabled **before** you send traffic. Traces sent before it is enabled are not searchable.
   Check it with:

    ```bash
    aws xray get-trace-segment-destination --region <region>
    ```

    Expected: `"Destination": "CloudWatchLogs"` and `"Status": "ACTIVE"`.

3. Access to the space for the people who will verify (space admins or IAM Identity Center users), and the domain URL
   `https://<domain-name>.cloudwatch-omni.global.app.aws`.

**Supported compute, versions and Regions**

| Item | Requirement |
| --- | --- |
| Regions | A Region where [Omni is available](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-supported-regions.html): us-east-1, us-east-2, us-west-2, ca-central-1, sa-east-1, ap-south-1, ap-southeast-1, ap-southeast-2, ap-northeast-1, eu-central-1, eu-west-1, eu-west-2. Synthesis warns for other Regions. |
| Compute | Linux EC2 nodes (the AWS-native pattern's managed node group, or the existing cluster's Linux nodes). The agent is a host-network DaemonSet, so Fargate pods cannot reach it. Windows nodes are not covered (Application Signals is not supported on Windows). EKS Auto Mode is not qualified by this walkthrough. |
| Add-on | `amazon-cloudwatch-observability` **v8.0.0 or later** (the OTLP endpoint is on by default from 8.0.0). Default pin: `v8.0.1-eksbuild.1`, the EKS default build for Kubernetes 1.35 on 2026-12-25. List builds with `aws eks describe-addon-versions --addon-name amazon-cloudwatch-observability --kubernetes-version <version> --query 'addons[0].addonVersions[].addonVersion'`. |
| Kubernetes | The pattern default (1.35). The add-on supports 1.23 and later. |
| Sample images | `public.ecr.aws/docker/library/python:3.15.3-slim` and `ghcr.io/open-telemetry/opentelemetry-operator/autoinstrumentation-python:0.67b1`. Nodes need egress to both registries. |
| Tools | AWS CLI v2, kubectl, Node.js 22.13+, and the accelerator checkout with `npm ci`. |

