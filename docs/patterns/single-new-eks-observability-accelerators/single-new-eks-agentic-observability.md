---
title: "AI agent traces in Langfuse"
description: "Deploy a Strands agent and the Bifrost gateway on EKS Auto Mode and follow each request as one Langfuse trace."
---

# AI agent traces in Langfuse

## Objective

This pattern traces an AI agent that runs on Amazon EKS. A [Strands Agents](https://strandsagents.com/) agent and the [Bifrost](https://github.com/maximhq/bifrost) LLM gateway both send OpenTelemetry traces straight to [Langfuse](https://langfuse.com/). Neither one goes through a shared collector. The agent puts a W3C `traceparent` header on every model request, so the agent span, the tool span and the gateway and model spans all land in one Langfuse trace.

The pattern deploys:

- An Amazon EKS Auto Mode cluster with the accelerator's AWS-native observability add-ons and control plane logging, the same base as the [AWS Native EKS Auto Mode](single-new-eks-automode-awsnative-observability.md) pattern.
- A sample agent, `eks-sample-agent`. It answers EKS troubleshooting questions with one read-only tool, `lookup_eks_runbook`.
- Bifrost in the `llm-gateway` namespace. It sends model calls to a deterministic fixture model (the default) or to Amazon Bedrock.
- Langfuse in the `langfuse` namespace (self-hosted, the default), or a connection to a Langfuse project you already run.
- External Secrets Operator, which syncs the Langfuse API keys from AWS Secrets Manager into Kubernetes Secrets. Kubernetes manifests never hold a key.

Prompt, response and tool bodies are redacted by default. The traces keep the structure, timings, model name and token usage.

## Architecture

![AI agent tracing with Langfuse](../../images/architecture/single-new-eks-agentic-observability.svg)

The telemetry route and the inference route are separate. Traces go from each workload to Langfuse. Model requests go only from the agent through Bifrost to the model.

```mermaid
flowchart LR
%% accelerator-map
accTitle: Agentic observability with Langfuse
accDescr: Model requests go from the agent through Bifrost to the fixture model or Amazon Bedrock, while the agent and Bifrost each send OTLP spans straight to Langfuse.
  subgraph route_a["Inference, fixture mode (default)"]
    eks_a0["Amazon EKS eks-sample-agent"] -->|OpenAI-compatible request with traceparent| eks_a1["Amazon EKS Bifrost gateway"] -->|fixture mode| eks_a2["Amazon EKS fixture-model"]
  end
  subgraph route_b["Inference, bifrost mode"]
    eks_b0["Amazon EKS eks-sample-agent"] -->|request with traceparent| eks_b1["Amazon EKS Bifrost gateway"] -->|Pod Identity, configured model only| bedrock_b2["Amazon Bedrock"]
  end
  subgraph route_c["Agent telemetry"]
    eks_c0["Amazon EKS eks-sample-agent"] -->|OTLP/HTTP agent and tool spans| eks_c1["Amazon EKS Langfuse"]
  end
  subgraph route_d["Gateway telemetry"]
    eks_d0["Amazon EKS Bifrost gateway"] -->|OTLP/HTTP gateway and model spans| eks_d1["Amazon EKS Langfuse"]
  end
  subgraph route_e["Credentials"]
    secrets_e0["AWS Secrets Manager Langfuse keys"] -->|synced by| eks_e1["Amazon EKS External Secrets Operator"] -->|Kubernetes Secrets| eks_e2["Amazon EKS agent, Bifrost and Langfuse pods"]
  end
```

What the pattern sets up:

| Concern | How it is done |
| --- | --- |
| Agent image | Built from `lib/single-new-eks-agentic-observability-pattern/agent` as a CDK `DockerImageAsset` (linux/amd64) |
| Gateway | Bifrost Helm chart `2.1.54` (image `v2.9.2`) |
| Langfuse | Langfuse Helm chart `2.4.1` (Langfuse v4) and ClickHouse operator chart `0.0.9`, on encrypted gp3 volumes (`auto-ebs-sc`) |
| Bedrock access | An EKS Pod Identity association for the `bifrost` service account. The role allows only `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on the configured inference profile and its foundation model |
| Credentials | Secrets Manager secrets synced by External Secrets Operator. Its role can read only this stack's Langfuse secrets |
| Network | All Services are `ClusterIP`. NetworkPolicies let only the `agents` namespace reach Bifrost, and only Bifrost reach the fixture model. The pattern turns on the EKS Auto Mode network policy controller (the `amazon-vpc-cni` ConfigMap in `kube-system`) so the policies are enforced |
| Pods | Explicit requests and limits, non-root, read-only root file system, all capabilities dropped |
| Application Signals | The CloudWatch Observability add-on's auto-monitor excludes the `agents`, `llm-gateway` and `langfuse` namespaces, because those workloads send their own traces |

## Prerequisites

Ensure that you have installed the following tools on your machine.

1. [aws cli](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
2. [kubectl](https://Kubernetes.io/docs/tasks/tools/)
3. [cdk](https://docs.aws.amazon.com/cdk/v2/guide/getting-started.html#getting-started-install)
4. [npm](https://docs.npmjs.com/cli/v8/commands/npm-install/)
5. Docker, to build the agent image during deployment
6. Python 3.10 or later, to run the trace checker

For Bedrock mode you also need access to the model in your Region. The default is the Claude Haiku 4.5 cross-Region inference profile `us.anthropic.claude-haiku-4-5-20251001-v1:0`, which is available in US Regions.

## Configuration

The pattern reads the `agentObservability` object from `cdk.json`. You can override it with `-c agentObservability='<json>'`. Fields you leave out keep their defaults.

| Field | Default | Meaning |
| --- | --- | --- |
| `modelMode` | `fixture` | `fixture` answers from an in-cluster deterministic model and makes no Bedrock calls. `bifrost` sends model calls through Bifrost to Amazon Bedrock |
| `telemetryDestination` | `langfuse` | `none` turns tracing off |
| `captureContent` | `false` | `true` records prompt, response and tool bodies in spans |
| `environment` | `dev` | Value of the `deployment.environment.name` resource attribute |
| `agentReplicas` | `1` | Agent replicas |
| `bedrock.modelId` | `us.anthropic.claude-haiku-4-5-20251001-v1:0` | The only model or inference profile Bifrost may invoke |
| `bedrock.maxTokens` | `256` | Upper bound on generated tokens for each model call |
| `langfuse.mode` | `self-hosted` | `external` sends to a Langfuse project you already run |
| `langfuse.baseUrl` | | Required for `external`. An `https` URL such as `https://cloud.langfuse.com` |
| `langfuse.secretName` | `<stack name>/langfuse-api-keys` | Secrets Manager secret with the keys. Required for `external` |

## Deploying

1. Clone your forked repository

```sh
git clone https://github.com/aws-observability/cdk-aws-observability-accelerator.git
```

2. Install the AWS CDK Toolkit globally on your machine using

```bash
npm install -g aws-cdk
```

3. Install project dependencies by running `npm install` in the main folder of this cloned repository

4. Deploy the pattern. The default is fixture mode with self-hosted Langfuse, and it makes no Bedrock calls.

```bash
make build
make pattern single-new-eks-agentic-observability deploy
```

The first deployment takes about 40 minutes. The Langfuse release waits for ClickHouse to become ready.

To call Amazon Bedrock instead of the fixture model, deploy with Bedrock mode:

```bash
make pattern single-new-eks-agentic-observability deploy -c agentObservability='{"modelMode":"bifrost"}'
```

### Use an existing Langfuse project

Create a secret with the project's API keys, then deploy with `external` mode. This skips the in-cluster Langfuse, so the cluster is smaller.

```bash
aws secretsmanager create-secret --name team-a/langfuse \
  --secret-string '{"publicKey":"pk-lf-...","secretKey":"sk-lf-..."}'

make pattern single-new-eks-agentic-observability deploy -c agentObservability='{
  "langfuse": {"mode": "external", "baseUrl": "https://cloud.langfuse.com", "secretName": "team-a/langfuse"}}'
```

Give each team its own Langfuse project and its own secret. The External Secrets Operator role can read only the secret you name, so one stack cannot read another team's keys.

### GitOps delivery

This pattern deploys the workloads with the CDK. An Argo CD app-of-apps variant of the agent layer is a planned follow-up.

## Verify the resources

Update your kubeconfig. The command is in the stack output `ConfigCommand`.

```bash
aws eks update-kubeconfig --name single-new-eks-agentic-observability-accelerator --region <your region> \
  --role-arn <role ARN from the stack output>
```

Check that the workloads are running and that the secrets have synced:

```bash
kubectl get pods -n agents
kubectl get pods -n llm-gateway
kubectl get pods -n langfuse
kubectl get externalsecrets -A
```

Output from a cluster in Bedrock mode. In fixture mode the `agents` namespace also runs a `fixture-model` pod.

```console
NAME                                READY   STATUS    RESTARTS   AGE
eks-sample-agent-66994c7cf8-snfw2   1/1     Running   0          2m55s
NAME                       READY   STATUS    RESTARTS   AGE
bifrost-7ff4844d95-2czg4   1/1     Running   0          2m56s
NAME                                      READY   STATUS    RESTARTS        AGE
langfuse-clickhouse-0-0-0                 1/1     Running   0               6m18s
langfuse-keeper-0-0                       1/1     Running   0               5m13s
langfuse-postgresql-0                     1/1     Running   0               9m41s
langfuse-redis-5f998fc894-w4jqj           1/1     Running   0               5m16s
langfuse-s3-all-in-one-5d4679744b-4gflt   1/1     Running   0               9m26s
langfuse-web-6b74fcc596-l77f9             1/1     Running   0               7m20s
langfuse-worker-6bf5fb5b4c-jv8t4          1/1     Running   1 (4m17s ago)   7m20s
NAMESPACE     NAME                STORETYPE            STORE                     REFRESH INTERVAL   STATUS         READY   LAST SYNC
agents        langfuse-api-keys   ClusterSecretStore   agentic-secrets-manager   1h                 SecretSynced   True    21m
langfuse      langfuse-init       ClusterSecretStore   agentic-secrets-manager   1h                 SecretSynced   True    21m
llm-gateway   langfuse-otlp       ClusterSecretStore   agentic-secrets-manager   1h                 SecretSynced   True    21m
```

### Send one synthetic request

Forward the agent port to your workstation. Bind it to `127.0.0.1` only.

```bash
kubectl -n agents port-forward --address 127.0.0.1 svc/eks-sample-agent 18080:8080
```

In another terminal, send one request:

```bash
curl -s http://127.0.0.1:18080/invoke -H 'content-type: application/json' \
  -d '{"prompt":"My pod is in CrashLoopBackOff. What should I check?","session_id":"live-fixture-2"}'
```

The response contains the answer and the trace ID:

```json
{"answer":"From the EKS runbook: CrashLoopBackOff: run `kubectl describe pod` and `kubectl logs --previous`, check the container's exit code and its memory limit, then fix the image or configuration.","trace_id":"dfc677215fdb2b1aa414a93878098e14","session_id":"live-fixture-2","pod":"eks-sample-agent-58d46459c-jmpc2"}
```

### Check the trace

Forward the Langfuse port, then run the trace checker. It reads the keys from the Kubernetes Secret, so they are never shown on screen.

```bash
kubectl -n langfuse port-forward --address 127.0.0.1 svc/langfuse-web 13000:3000
```

```bash
export LANGFUSE_PUBLIC_KEY=$(kubectl -n agents get secret langfuse-api-keys -o jsonpath='{.data.LANGFUSE_PUBLIC_KEY}' | base64 -d)
export LANGFUSE_SECRET_KEY=$(kubectl -n agents get secret langfuse-api-keys -o jsonpath='{.data.LANGFUSE_SECRET_KEY}' | base64 -d)
python3 lib/single-new-eks-agentic-observability-pattern/agent/verify_trace.py \
  --base-url http://127.0.0.1:13000 --trace-id <trace_id>
```

The checker asserts one agent root span, one tool span and two model calls under it, token usage counted once on the model generations, and no prompt or response content. Expected output:

```console
trace dfc677215fdb2b1aa414a93878098e14: 8 observations
- [SPAN] invoke_agent eks-sample-agent
  - [SPAN] chat model=openai/fixture-model
    - [GENERATION] /v1/chat/completions model=fixture-model
      - [GENERATION] chat fixture-model model=fixture-model usage={'input': 49, 'output': 8, 'total': 57}
  - [TOOL] lookup_eks_runbook
  - [SPAN] chat model=openai/fixture-model
    - [GENERATION] /v1/chat/completions model=fixture-model
      - [GENERATION] chat fixture-model model=fixture-model usage={'input': 73, 'output': 36, 'total': 109}
PASS: agent root, tool span, 2 gateway generations, 166 tokens counted once, content redacted
```

## What you see in Langfuse

Open `http://127.0.0.1:13000` and sign in as `admin@agentic-observability.local`. Get the password with:

```bash
kubectl -n langfuse get secret langfuse-init -o jsonpath='{.data.adminPassword}' | base64 -d; echo
```

Open the project **EKS agents**, then **Tracing**. Each request is one trace:

- `invoke_agent eks-sample-agent` is the root span, from the agent. It carries the session ID, the model mode and the pod name.
- Each `chat` span is one model turn by the agent. Under it, Bifrost adds the `/v1/chat/completions` gateway span and the provider generation with the model name and token usage.
- `lookup_eks_runbook` is the tool span.
- Input and output show `[REDACTED]`.

![Langfuse trace in fixture mode](../images/agentic-observability/langfuse-trace-fixture.png)

*Fixture mode in Langfuse v4.98.0, 25 December 2026.*

In Bedrock mode the same request gives the same trace shape. The generations show the Claude Haiku 4.5 inference profile, its token usage and the cost Langfuse calculates from it. One request made two Bedrock calls, 1,557 tokens in total, about $0.002:

```console
- [SPAN] invoke_agent eks-sample-agent
  - [SPAN] chat model=bedrock/us.anthropic.claude-haiku-4-5-20251001-v1:0
    - [GENERATION] /v1/chat/completions model=us.anthropic.claude-haiku-4-5-20251001-v1:0
      - [GENERATION] chat us.anthropic.claude-haiku-4-5-20251001-v1:0 ... usage={'input': 652, 'output': 60, 'total': 712}
  - [TOOL] lookup_eks_runbook
  - [SPAN] chat model=bedrock/us.anthropic.claude-haiku-4-5-20251001-v1:0
    - [GENERATION] /v1/chat/completions model=us.anthropic.claude-haiku-4-5-20251001-v1:0
      - [GENERATION] chat us.anthropic.claude-haiku-4-5-20251001-v1:0 ... usage={'input': 763, 'output': 82, 'total': 845}
PASS: agent root, tool span, 2 gateway generations, 1557 tokens counted once, content redacted
```

![Langfuse trace in Bedrock mode](../images/agentic-observability/langfuse-trace-bedrock.png)

*Bedrock mode in Langfuse v4.98.0, 25 December 2026.*

Token usage is reported once. Bifrost reports it on the model generation, and the agent removes its own copy from the `chat` span so the trace total is not doubled. The fixture model reports deterministic token counts and has no price, so its costs show `$0.00`.

To record content while you debug, deploy with `"captureContent": true`. Turn it off again before real users send prompts.

## Cost

You pay for:

- EKS: the cluster fee, plus Auto Mode compute for the nodes. Self-hosted Langfuse needs about 2 vCPU and 5 GiB of memory in requests, and that is most of the pattern's compute.
- Amazon EBS: about 47 GiB of encrypted gp3 volumes for Langfuse (ClickHouse 20 GiB, keeper 5 GiB, PostgreSQL 10 GiB, Redis 2 GiB, S3-compatible store 10 GiB).
- AWS Secrets Manager: two secrets for self-hosted Langfuse, or the one you bring.
- CloudWatch: control plane logs and Container Insights, as in the AWS-native pattern.
- Amazon Bedrock, in Bedrock mode only. Each request makes two model calls, a tool call and an answer. Each call generates at most `bedrock.maxTokens` tokens (256 by default). Use [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) for your model. Fixture mode makes no Bedrock calls.

The agent does not send requests by itself. You pay for Bedrock only when you call `/invoke`.

## Troubleshooting

**The `langfuse-web` pod restarts.** Check `kubectl -n langfuse logs deploy/langfuse-web`. Langfuse needs the initial project secret key to start with `sk-lf-`. The stack stores a random suffix and the ExternalSecret adds the prefix. If you change the secret by hand, keep the `secretKeySuffix` field without the prefix.

**Langfuse returns `500` on OTLP ingestion and logs `SignatureDoesNotMatch`.** Check whether the Langfuse pods have `opentelemetry-auto-instrumentation-*` init containers: `kubectl -n langfuse get pods -o jsonpath='{.items[*].spec.initContainers[*].name}'`. Application Signals auto-monitor injects them into every new pod by default, and the injected Node.js SDK breaks Langfuse's uploads to its S3-compatible store. The pattern excludes its namespaces from auto-monitor. If you deployed an earlier version, update the stack, then restart the pods with `kubectl -n langfuse rollout restart deployment`.

**ExternalSecrets show `SecretSyncedError`.** Run `kubectl describe externalsecret -n agents langfuse-api-keys`. Check that the Secrets Manager secret exists in the stack's Region and has the `publicKey` and `secretKey` (external) or `secretKeySuffix` (self-hosted) fields.

**The trace checker finds no trace.** Langfuse v4 ingests through a queue, so a trace takes a few seconds to appear. The checker waits up to `--timeout` seconds. Langfuse v4 no longer serves the v1 traces API. The checker uses `/api/public/v2/observations`.

**The agent spans and the Bifrost spans are in different traces.** The agent puts `traceparent` on its gateway requests through an `httpx2` event hook, because the OpenAI SDK it uses is built on `httpx2`. A standard `httpx` instrumentation does not see those requests. If you replace the model client, keep the header.

**The agent returns `502`.** Check `kubectl -n llm-gateway logs deploy/bifrost`. In Bedrock mode an `AccessDenied` error means the model ID in the request does not match `bedrock.modelId`. The gateway role allows only that model.

**A request to Bifrost from another namespace hangs.** That is the NetworkPolicy. Only pods in the `agents` namespace can reach the gateway. EKS Auto Mode enforces NetworkPolicies only while `enable-network-policy-controller: "true"` is set in the `amazon-vpc-cni` ConfigMap in `kube-system`. Check it with `kubectl -n kube-system get configmap amazon-vpc-cni -o yaml`.

## Teardown

Run the following command from the root of this repository:

```bash
make pattern single-new-eks-agentic-observability destroy
```

This deletes the cluster, the self-hosted Langfuse data and the Secrets Manager secrets the stack created. Secrets Manager keeps deleted secrets for a recovery window before it removes them, so you cannot reuse the same stack name for a new secret until then. For an external Langfuse project, the stack never changes the project or your secret, so both stay. Delete the secret yourself if you no longer need it. If any EBS volumes from the Langfuse stateful sets remain, find them by the `kubernetes.io/created-for/pvc/namespace=langfuse` tag and delete them.
