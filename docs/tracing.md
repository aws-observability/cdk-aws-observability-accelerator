---
assistant_task: "Ask for the service name, Region and sample time. Walk me through this guide’s receiver and X-Ray checks, then explain how I could correlate one sampled trace with its logs."
title: Explore traces
description: Follow an instrumented EKS request through AWS Distro for OpenTelemetry to its spans in AWS X-Ray.
---

# Tracing on Amazon EKS

## Instrumentation

The [Auto Mode with Grafana pattern](patterns/single-new-eks-observability-accelerators/single-new-eks-automode-opensource-observability.md) installs an ADOT collector with a trace pipeline that exports to AWS X-Ray. Your workload must emit spans. Use an OpenTelemetry SDK or auto-instrumentation, set a recognizable service name, and propagate trace context across service calls. [OpenTelemetry language guides](https://opentelemetry.io/docs/languages/)

## Deploying on Amazon EKS

### Find the trace receiver

Check your current cluster, then locate the collector and its service. Look for the collector whose traces pipeline exports to `awsxray`. Match the service's namespace, selector and ports to that collector.

```bash
kubectl config current-context
kubectl get opentelemetrycollectors -A
kubectl get svc -A -o custom-columns='NAMESPACE:.metadata.namespace,SERVICE:.metadata.name,PORTS:.spec.ports[*].port'
```

For OTLP/gRPC, point the application's `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` at `http://<service>.<namespace>.svc:4317` when that port is exposed. Set `OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=grpc` for SDKs that select the transport through the environment. For OTLP/HTTP, use `http/protobuf` and the receiver's HTTP endpoint on port `4318` with the `/v1/traces` path. Use the scheme and authentication configured for your receiver. [OTLP exporter configuration](https://opentelemetry.io/docs/languages/sdk-configuration/otlp-exporter/)

### Building container image

The trace lookup also works with an instrumented application you already run. For a standalone example, clone the ADOT Go sample and build an image for your nodes. This example targets x86 nodes. Use `linux/arm64` for Graviton.

```bash
git clone https://github.com/aws-observability/aws-otel-community.git
cd aws-otel-community/sample-apps/go-sample-app
docker buildx build --platform linux/amd64 --load -t go-sample-app:trace-demo .
```

### Publishing on Amazon ECR

For an existing ECR repository named `go-sample-app` in the cluster's Region, authenticate and push the image. Create a demo repository first if needed.

```bash
ECR_URI=$(aws ecr describe-repositories --region "$AWS_REGION" --repository-names go-sample-app --query 'repositories[0].repositoryUri' --output text)
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "${ECR_URI%%/*}"
docker tag go-sample-app:trace-demo "$ECR_URI:trace-demo"
docker push "$ECR_URI:trace-demo"
```

<span id="deploying-on-amazon-eks_1"></span>

### Deploying and testing

Set `TRACE_ENDPOINT` to the OTLP/gRPC service you discovered. In your chosen demo namespace, create the sample Deployment with that endpoint and forward its HTTP port.

```bash
kubectl create deployment go-sample-app --image="$ECR_URI:trace-demo" --dry-run=client -o yaml \
  | kubectl set env --local -f - OTEL_EXPORTER_OTLP_TRACES_ENDPOINT="$TRACE_ENDPOINT" -o yaml \
  | kubectl apply -f -
kubectl rollout status deployment/go-sample-app
kubectl port-forward deployment/go-sample-app 8080:8080
```

In another terminal, send a request that creates an outbound HTTP span. Note the time and look for the service `go-sample-app`.

```bash
curl http://localhost:8080/outgoing-http-call
```

## Visualizing traces

Open **CloudWatch → X-Ray traces → Traces** in the collector's account and Region. Set the time range around your request and filter for the actual service name. For an application that reports `checkout`, use this X-Ray filter expression.

```text
service("checkout")
```

Open a sampled trace ID. The timeline shows parent and child spans, when each started, and its duration. A long downstream span can account for much of a slow parent request. [X-Ray filter expressions](https://docs.aws.amazon.com/xray/latest/devguide/xray-console-filters.html)

In a Grafana workspace with the X-Ray data source configured, open **Explore**, select **X-Ray** and **Trace List**, and use the same Region, filter and interval. Open the trace ID to inspect the same request.

[![An AWS X-Ray trace in the multi-account pattern's Grafana workspace](patterns/images/multi-acc-new-eks-mixed-observability-pattern-amg-xray.png)](patterns/images/multi-acc-new-eks-mixed-observability-pattern-amg-xray.png)

## If the request is missing

Check the workload's service name and sampling, the receiver's protocol and port, and the collector's export logs. If the application includes trace IDs in structured logs, use the ID to find the matching [workload event](logs.md). To compare this request with the behavior of the wider fleet, open the [metrics guide](metrics.md).

## Clean up the sample

Stop port forwarding with Ctrl+C. If you deployed the demo, remove it with `kubectl delete deployment go-sample-app` in the same namespace and delete the demo image tag from ECR when you are finished.

## Resources

- [ADOT tracing with AWS X-Ray](https://aws-otel.github.io/docs/getting-started/x-ray/)
- [EKS Auto Mode pattern implementation](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/lib/single-new-eks-opensource-observability-pattern/automode.ts)
- [One Observability Workshop](https://catalog.workshops.aws/observability/en-US/)

## Follow a model call or an agent session

A single application trace can contain a call to a Bedrock model. An agent session can contain several turns and tool calls. Start with the request or session identifier and inspect the duration and outcome of each child span. The roadmap distinguishes EKS caller instrumentation from a standalone managed Runtime. [Bedrock model calls](managed-ai.md#amazon-bedrock-model-invocations) · [AgentCore sessions](agentcore.md)
