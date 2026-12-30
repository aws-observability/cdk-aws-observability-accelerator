# EKS cluster starter

<a id="single-cluster-setup"></a>

## Architecture

![Cluster foundation](../../images/architecture/single-new-eks-cluster.svg)

[View the CDK implementation](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/lib/single-new-eks-cluster-pattern/index.ts).

## Objective

This pattern deploys one production grade Amazon EKS cluster, without any Observability add-on.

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
make pattern single-new-eks-cluster deploy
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
cert-manager               Active   7m8s
default                    Active   13m
external-secrets           Active   7m9s
kube-node-lease            Active   13m
kube-public                Active   13m
kube-system                Active   13m
prometheus-node-exporter   Active   7m9s
```

## Teardown

You can teardown the whole CDK stack with the following command:

```bash
make pattern single-new-eks-cluster destroy
```

aws