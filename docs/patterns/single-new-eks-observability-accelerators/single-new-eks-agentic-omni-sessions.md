# Agent sessions in CloudWatch Omni

## Objective

Follow one conversation with an EKS-hosted agent across several turns in **CloudWatch Omni → Agent sessions**, even when different pods serve the turns.

This guide extends the [agentic observability pattern](./single-new-eks-agentic-observability.md) with a `cloudwatch` telemetry destination. The sample Strands agent runs as two replicas behind one Kubernetes Service, exports its spans directly from the AWS Distro for OpenTelemetry (ADOT) Python distribution to the X-Ray OTLP endpoint, and sets an opaque `session.id` on the root span of every turn. Omni groups traces into sessions using that attribute ([Agent sessions](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-agent-sessions.html)).

The destination is opt-in. Without it the pattern keeps its default destination and no CloudWatch resources are created.
