---
title: "Onboard a service into CloudWatch Omni"
description: "Send one namespace's traces, metrics and logs to CloudWatch and find the service in an existing Omni space."
advisor_base: "single-new-eks-awsnative-observability"
advisor_context: '{"omniOnboarding":{"enabled":true,"environmentName":"omni-walkthrough"}}'
---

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
- excludes the sample namespace from Application Signals Auto monitor for Java, Python, Node.js and .NET, so the
  OpenTelemetry SDK configured below is the only instrumentation in that namespace;
- deploys a two-service sample in one namespace: `omni-frontend` calls `omni-backend` over HTTP, and a bounded
  traffic generator calls the frontend.

## Architecture

![Omni onboarding for one namespace](../../images/architecture/single-new-eks-awsnative-omni-onboarding.svg)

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

## Configure

Add the option to `cdk.json` context, or pass it as JSON on the command line:

```json
"omniOnboarding": {
  "enabled": true,
  "namespace": "omni-sample",
  "environmentName": "omni-walkthrough",
  "spaceAccount": "<space account ID>",
  "spaceRegion": "<space Region>"
}
```

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `false` | Turns the walkthrough on. |
| `namespace` | `omni-sample` | Dedicated namespace for the sample; also the `service.namespace` that groups both services as one application on the Omni map. `default`, `kube-system` and `amazon-cloudwatch` are rejected. |
| `environmentName` | `omni-sample` | `deployment.environment.name` on every signal. Use the same value on every replica, or Omni splits the service into more than one node. |
| `cloudWatchAddOnVersion` | `v8.0.1-eksbuild.1` | Add-on build, 8.0.0 or later. |
| `sampleApp` | `true` | `false` removes the sample and keeps the add-on settings. |
| `spaceAccount`, `spaceRegion` | unset | When set, synthesis fails if the stack targets another account or Region. |

The sample pods set exactly the variables the Omni EKS guide documents, plus the downward-API pod attributes the
agent uses to attribute telemetry to the pod:

```text
OTEL_SERVICE_NAME=omni-frontend            # omni-backend on the backend
OTEL_RESOURCE_ATTRIBUTES=service.namespace=omni-sample,deployment.environment.name=omni-walkthrough,k8s.namespace.name=...,k8s.pod.name=...,k8s.pod.uid=...
OTEL_EXPORTER_OTLP_ENDPOINT=http://cloudwatch-agent.amazon-cloudwatch.svc.cluster.local:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_TRACES_EXPORTER=otlp
OTEL_METRICS_EXPORTER=otlp
OTEL_LOGS_EXPORTER=otlp
```

!!! note
    The Omni guide also lists `OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true` for Python. With the
    OpenTelemetry Python distro 0.67b1 used here, that switch is deprecated: when it was set, the local test exported
    no log records. Without it, the bundled `opentelemetry-instrumentation-logging` package exports standard library
    log records with their trace and span IDs, which is what the sample relies on.

The Python OpenTelemetry distro and instrumentations come from the OpenTelemetry Operator's published
auto-instrumentation image, copied into the pod by an init container and loaded through `PYTHONPATH`, which is what
`opentelemetry-instrument` does. The standard library HTTP client is instrumented automatically, and the WSGI server
is wrapped with the OpenTelemetry WSGI middleware. The pods have no AWS credentials: only the CloudWatch agent signs
requests. Every container runs as a non-root user with a read-only root filesystem, no Linux capabilities and CPU and
memory limits. The traffic generator runs a 60-request burst (one request every 5 seconds) every 10 minutes.

## Deploy

New cluster:

Pass the option with `-c` (or set it in `cdk.json`; `make pattern` does not forward `-c`):

```bash
make build
npx cdk --app "npx ts-node bin/single-new-eks-awsnative-observability.ts" deploy \
  -c omniOnboarding='{"enabled":true,"environmentName":"omni-walkthrough","spaceAccount":"111122223333","spaceRegion":"us-west-2"}'
```

Existing cluster (set `existing.cluster.name` and `existing.kubectl.rolename` as described in the
[existing-cluster guide](../existing-eks-observability-accelerators/existing-eks-awsnative-observability.md)):

```bash
npx cdk --app "npx ts-node bin/existing-eks-awsnative-observability.ts" deploy \
  -c omniOnboarding='{"enabled":true,"environmentName":"omni-walkthrough"}'
```

If the existing cluster already has the `amazon-cloudwatch-observability` add-on, the stack takes it over with
`resolveConflicts: OVERWRITE` and replaces its configuration values. Merge any settings you need into the add-on
configuration first.

## Verify on the cluster

```bash
aws eks update-kubeconfig --name <cluster> --region <region>
aws eks describe-addon --cluster-name <cluster> --addon-name amazon-cloudwatch-observability \
  --query 'addon.[addonVersion,status]' --output text
kubectl -n amazon-cloudwatch get daemonset cloudwatch-agent
kubectl -n omni-sample get deploy,svc,cronjob
kubectl -n omni-sample create job omni-traffic-now --from=cronjob/omni-traffic
kubectl -n omni-sample logs deploy/omni-frontend --tail=3
```

Expected: the add-on is `ACTIVE` at your 8.x build, the DaemonSet pods are ready, both Deployments are `1/1`, and the
frontend log shows `frontend received widget from backend`.

## Find it in Omni

Open `https://<domain-name>.cloudwatch-omni.global.app.aws`, choose the space, and set the time range to include the
traffic (allow about five minutes for the first data).

1. **Service and dependency.** Open **Application map**, grouped by **Application**. Find the application
   `omni-sample` (the `service.namespace`). It contains the services `omni-frontend` and `omni-backend`, with a
   **Calls** relationship from `omni-frontend` to `omni-backend`. Filter **Environment** by `omni-walkthrough` to
   isolate the sample. Open `omni-frontend` and choose **Dependencies › Callees**: `omni-backend` is listed with the
   `GET` operation.
2. **Matching trace.** From the service, choose **Analyze traces** and open a recent trace. The Timeline shows the
   `omni-frontend` `SERVER` span, its `CLIENT` child (`GET`, `url.full` ending in `/api/item`), and the
   `omni-backend` `SERVER` span, all with one trace ID. The same trace in SQL:

    ```sql
    SELECT `@timestamp`, traceId, spanId, parentSpanId, kind, name,
           resource['attributes']['service.name'] AS service,
           resource['attributes']['deployment.environment.name'] AS environment
    FROM "traces.default"
    WHERE `@timestamp` >= NOW() - INTERVAL '30' MINUTE
      AND resource['attributes']['service.namespace'] = 'omni-sample'
    ORDER BY `@timestamp` DESC
    LIMIT 20
    ```

    Pick one `traceId` and run `SELECT * FROM "traces.default" WHERE traceId = '<trace-id>'` to see all three spans.
3. **Log line for the trace.** In the trace header choose **Show logs for this trace**, or query:

    ```sql
    SELECT `@timestamp`, `@logGroupName`, `@message`
    FROM "logs.default"
    WHERE `@timestamp` >= NOW() - INTERVAL '30' MINUTE
      AND traceId = '<trace-id>'
    LIMIT 20
    ```

    Expected: `frontend received widget from backend` and `backend served item widget` from
    `/aws/cwagent/<cluster>/otlp`, carrying `service.name` and `deployment.environment.name`.
4. **Fresh metric.** In **Explore metrics**, switch to **Code** and run:

    ```promql
    sum by ("@resource.service.name", "@resource.deployment.environment.name") (
      {"omni_sample.requests", "@resource.service.namespace"="omni-sample"}
    )
    ```

    Expected: one series per service with `@resource.deployment.environment.name="omni-walkthrough"`, increasing
    after each traffic burst.

### Check the same data from the CLI

These commands read the CloudWatch stores behind the space (run in the space's account and Region). They were run
against the live test deployment; output excerpts are in the PR.

```bash
# Spans in Transaction Search: one trace with the frontend SERVER and CLIENT spans and the backend SERVER span
QID=$(aws logs start-query --log-group-name aws/spans --start-time $(date -d '-30 min' +%s) --end-time $(date +%s) \
  --query-string 'filter resource.attributes.service.namespace = "omni-sample"
    | stats count(*) as spans by resource.attributes.service.name, kind, name' --query queryId --output text)
aws logs get-query-results --query-id "$QID"

# Log records for one trace in the OTLP log group
QID=$(aws logs start-query --log-group-name /aws/cwagent/<cluster>/otlp --start-time $(date -d '-30 min' +%s) --end-time $(date +%s) \
  --query-string "filter traceId = '<trace-id>' | fields @timestamp, @logStream, body, resource.attributes.service.name" \
  --query queryId --output text)
aws logs get-query-results --query-id "$QID"

# The custom counter and the span metrics that the agent computes, with PromQL
awscurl --service monitoring --region <region> -X POST "https://monitoring.<region>.amazonaws.com/api/v1/query" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -d 'query=sum by ("@resource.service.name", "span.name") ({"traces.span.metrics.calls", "@resource.service.namespace"="omni-sample"})'
```

Expected: span counts for `omni-frontend` `SERVER GET /`, `omni-frontend` `CLIENT GET`, and `omni-backend`
`SERVER GET /api/item`; the two log records `frontend received widget from backend` and `backend served item widget`
in streams `omni-sample/omni-sample/omni-frontend` and `omni-sample/omni-sample/omni-backend`; and
`traces.span.metrics.calls` series per service and span name. The agent adds `k8s.cluster.name`,
`k8s.workload.name`, `cloud.resource_id` and node attributes to every signal.

### Expected attributes

| Attribute | `omni-frontend` | `omni-backend` |
| --- | --- | --- |
| `service.name` | `omni-frontend` | `omni-backend` |
| `service.namespace` | `omni-sample` | `omni-sample` |
| `deployment.environment.name` | value of `environmentName` | value of `environmentName` |
| `k8s.namespace.name` | `omni-sample` | `omni-sample` |
| `k8s.cluster.name` | added by the agent | added by the agent |
| Span kinds | `SERVER` (`GET /`), `CLIENT` (`GET`) | `SERVER` (`GET /api/item`) |

## Diagnose a missing service

| Symptom | Check | Fix |
| --- | --- | --- |
| No service on the map, nothing in `"traces.default"` | `aws xray get-trace-segment-destination` | Ask the space owner to enable Transaction Search, then send new traffic. |
| Nothing arrives, no agent errors | `aws eks describe-addon ... --query addon.addonVersion` is 8.0.0 or later; `kubectl -n amazon-cloudwatch get svc cloudwatch-agent` lists 4317 and 4318 | Use an 8.x build; on older builds the receiver binds to `localhost`. |
| Agent logs `AccessDenied` | `kubectl -n amazon-cloudwatch get sa cloudwatch-agent -o jsonpath='{.metadata.annotations}'` shows `eks.amazonaws.com/role-arn`; the role has `CloudWatchAgentServerPolicy` | Redeploy the stack; restart the DaemonSet after fixing credentials. |
| Service appears under another name | `kubectl -n omni-sample get pod -l app.kubernetes.io/name=omni-frontend -o jsonpath='{.items[0].spec.containers[0].env}'` | `OTEL_SERVICE_NAME` must be on the application, never on the agent. |
| One service shows twice | Compare `deployment.environment.name` across replicas | Set the same `environmentName` on every replica. |
| Pods carry `instrumentation.opentelemetry.io/inject-*` annotations or `opentelemetry-auto-instrumentation-*` init containers | `kubectl -n omni-sample get pod -o jsonpath='{.items[*].spec.initContainers[*].name}'` lists more than `otel-python` | Application Signals Auto monitor admitted the pods before the exclusion applied. Its injected `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` (port 4316) and `OTEL_TRACES_SAMPLER=xray` override the sample's settings. Keep the exclusion and run `kubectl -n omni-sample rollout restart deploy/omni-frontend deploy/omni-backend`. |
| Backend missing, frontend present | Frontend log shows `could not reach backend` | Check the `omni-backend` Service and pod readiness. |
| Trace list shows only some requests | Transaction Search indexes 1 percent of spans as trace summaries by default | All spans are stored; query `"traces.default"` or raise the indexing percentage. |
| Metrics missing, traces present | Agent log shows HTTP 400 from the metrics endpoint | An attribute value is longer than 1024 characters; trim it. |

## Cost drivers

- The sample sends about 360 requests per hour (three spans, two log records and counter increments each), stored in
  Transaction Search (`aws/spans`), the OTLP log group and CloudWatch OTel metrics, at
  [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/).
- The cluster itself (EKS control plane, EC2 nodes, NAT gateway) is the main cost of the AWS-native pattern.
- The Omni space and its capabilities are billed to the space owner and are not changed by this stack.

## Teardown

Remove the sample and its instrumentation but keep the cluster, the space and every other signal:

```bash
npx cdk --app "npx ts-node bin/single-new-eks-awsnative-observability.ts" deploy \
  -c omniOnboarding='{"enabled":true,"sampleApp":false}'
kubectl get namespace omni-sample   # Expected: NotFound
```

This deletes the namespace, both Deployments and Services, the CronJob, the ConfigMap with the instrumented code and
the sample ServiceAccount. The add-on keeps its 8.x build and OTLP endpoint for other services. To return the
pattern to its defaults, remove `omniOnboarding` and deploy again: the add-on goes back to the pattern's automatic
version selection and empty configuration values.

To remove everything the accelerator created, run `make pattern single-new-eks-awsnative-observability destroy`.

Neither step touches the Omni domain, the space, its Dataset integration, Transaction Search, IAM Identity Center or
space access, or log groups and metrics that other workloads write. Telemetry already sent stays in CloudWatch until
the retention of each log group expires. The OTLP log group `/aws/cwagent/<cluster>/otlp` is shared by every
service that sends OTLP logs from the cluster, so do not delete it to remove the sample.

## What was verified

| Check | Result |
| --- | --- |
| Unit tests: disabled synthesis is identical to the default; enabled synthesis has the namespace, two Deployments and Services, the CronJob, the attributes, the add-on version and configuration, and the agent IAM role; `sampleApp: false`; invalid settings; the existing-cluster variant | Passed (`test/omni-onboarding.test.ts`). |
| Local: manifests extracted from `cdk synth` and applied unchanged to a kind cluster, with an OpenTelemetry Collector (file exporter) behind a `cloudwatch-agent.amazon-cloudwatch` Service | Every request reached the backend; each trace had the frontend `SERVER` and `CLIENT` spans and the backend `SERVER` span (the backend span's parent is the frontend `CLIENT` span); log records and the `omni_sample.requests` metric carried the same `service.name` and `deployment.environment.name`. |
| Live, new cluster (us-west-2, add-on `v8.0.1-eksbuild.1`, Transaction Search on) | Add-on `ACTIVE` with the configuration above; 60 of 60 generated requests succeeded; one trace ID across all three spans in `aws/spans`; both log records for that trace in `/aws/cwagent/<cluster>/otlp`; `omni_sample.requests` and `traces.span.metrics.calls` returned by PromQL with `deployment.environment.name="omni-walkthrough"`. |
| Live: Auto monitor exclusion | Before the exclusion covered every language, the sample pods received Java, Node.js and .NET injection and their traces were redirected to port 4316; after it, the pods only had the `otel-python` init container. |
| Live: Application Signals | `list-services` lists `omni-frontend` and `omni-backend` under the environment `eks:<cluster>/omni-sample`; `list-service-dependencies` returned an empty list in the queried window, while the spans and the X-Ray service graph show the call. |
| Live: teardown with `sampleApp: false` | The `omni-sample` namespace and its objects were removed; the CloudWatch add-on, the agent, the Container Insights and OTLP log groups and `aws/spans` stayed; deploying again with the sample restored it. |
| Omni web UI: application map, **Show logs for this trace**, Explore queries | **Not verified**: no Omni space was available to the tests. The SQL and PromQL follow the documented syntax; the underlying spans, logs and metrics were verified in CloudWatch. |
| Existing-cluster variant on a live cluster | Not deployed; covered by synthesis tests only. |
