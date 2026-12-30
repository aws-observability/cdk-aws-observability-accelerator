# Add CloudWatch to EKS

<a id="single-cluster-aws-native-observability"></a>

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

1. Either an existing EKS cluster, or you can setup a new one with  [EKS cluster starter](../single-new-eks-observability-accelerators/single-new-eks-cluster.md)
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

2. Edit `~/.cdk.json` by setting the kubectl role name; if you used EKS cluster starter to setup your cluster, the kubectl role name would be provided by the output of the deployment, on your command-line interface (CLI):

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

## Onboard a service into CloudWatch Omni (optional)

The `omniOnboarding` context option also works on an existing cluster. See
[Onboard an EKS service into an existing CloudWatch Omni space](../single-new-eks-observability-accelerators/single-new-eks-awsnative-omni-onboarding.md).

## Teardown

You can teardown the whole CDK stack with the following command:

```bash
make pattern existing-eks-awsnative-observability destroy
```

If you setup your cluster with EKS cluster starter, you also need to run:

```bash
make pattern single-new-eks-cluster destroy
```
