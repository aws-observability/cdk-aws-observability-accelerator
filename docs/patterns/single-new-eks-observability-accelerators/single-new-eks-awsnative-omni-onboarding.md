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

