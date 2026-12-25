# AWS CDK Observability Accelerator

<a id="aws-observability-accelerator-for-cdk"></a>

![GitHub](https://img.shields.io/github/license/aws-observability/cdk-aws-observability-accelerator)
[![Tests](https://github.com/aws-observability/cdk-aws-observability-accelerator/actions/workflows/e2e.yaml/badge.svg)](https://github.com/aws-observability/cdk-aws-observability-accelerator/actions/workflows/e2e.yaml)
[![go-github release (latest SemVer)](https://img.shields.io/github/v/release/aws-observability/cdk-aws-observability-accelerator?sort=semver)](https://github.com/aws-observability/cdk-aws-observability-accelerator/releases)

## New in 2027: agentic observability

Agent observability on EKS, with and without CloudWatch Omni. Follow one request from a [Strands Agents](https://strandsagents.com/) agent through its tool and the Bifrost LLM gateway to the model in Langfuse, or follow a whole conversation as one CloudWatch Omni Agent session.

<a href="https://aws-observability.github.io/cdk-aws-observability-accelerator/#agents"><picture><source srcset="docs/images/agentic-observability.webp" type="image/webp"><img src="docs/images/agentic-observability.gif" width="960" alt="Animated homepage showcase. The open-source path shows a model request travelling from the Strands agent through Bifrost to Amazon Bedrock, with spans going to Langfuse. The CloudWatch Omni path shows eight turns from two pods grouping into two Agent sessions by session.id."></picture></a>

- **Without Omni: [AI agent traces in Langfuse][agentic-guide].** A new Auto Mode pattern. The agent and Bifrost send OpenTelemetry traces straight to Langfuse, joined by W3C `traceparent`. Fixture model by default, Amazon Bedrock on request, bodies redacted by default.
- **With CloudWatch Omni: [AI agent sessions in CloudWatch Omni][sessions-guide].** ADOT Python exports spans with an opaque `session.id` to the X-Ray OTLP endpoint, and Omni groups every turn, even across pods.
- **[EKS service onboarding to CloudWatch Omni][omni-guide]**, **[Pod-to-pod flows with Network Flow Monitor][nfm-guide]** and **[OTel Container Insights][otel-guide]**: opt-in features of the AWS-native patterns.
- Ask the [pattern explorer][pattern-explorer] "trace my AI agents on EKS" or "pod-to-pod network traffic" to get the pattern and the feature guide. Draft notes: [v1.11.0][v1.11.0-notes].

[![Langfuse trace of one agent request: invoke_agent with two chat spans through Bifrost to Claude Haiku 4.5 on Amazon Bedrock, and the lookup_eks_runbook tool span][langfuse-trace]][agentic-guide]

```mermaid
flowchart LR
%% accelerator-map
accTitle: Agentic observability on Amazon EKS
accDescr: The sample agent calls the model through Bifrost, and its spans go either to Langfuse or, with session.id, through the X-Ray OTLP endpoint to CloudWatch Omni Agent sessions.
  subgraph route_a["Inference"]
    eks_a0["Amazon EKS Strands agent"] -->|model request with traceparent| eks_a1["Amazon EKS Bifrost gateway"] -->|fixture mode or Bedrock mode| bedrock_a2["Fixture model or Amazon Bedrock"]
  end
  subgraph route_b["Path 1: Langfuse"]
    eks_b0["Amazon EKS agent and Bifrost"] -->|OTLP/HTTP spans| eks_b1["Amazon EKS Langfuse"]
  end
  subgraph route_c["Path 2: CloudWatch Omni"]
    eks_c0["Amazon EKS agent pods"] -->|spans with session.id| xray_c1["AWS X-Ray OTLP endpoint"] -->|spans log group| cw_c2["Amazon CloudWatch Omni Agent sessions"]
  end
```

<!-- --8<-- [start:site-overview] -->
[Find your EKS observability pattern][pattern-explorer]. Describe your setup to preview a dashboard, compare CDK patterns, and get the guide and commands. Local AI assistants can use the same catalog through the [pattern advisor][advisor-guide].

[![EKS pattern explorer with an Auto Mode request and a matching Grafana dashboard][explorer-preview]][pattern-explorer]

The accelerator provides AWS CDK patterns for new and existing Amazon EKS clusters. Choose where to send your telemetry, then use the pattern’s guide to configure collection and verify the result in Amazon CloudWatch or Grafana.

Start with one of the 17 deployable CDK patterns. Twelve workload guides configure those stacks for specific telemetry, including NGINX traffic, JVM metrics and AI agent sessions in CloudWatch Omni. [Browse all 29 walkthroughs][pattern-guides].

Depending on the stack, you can follow a request in AWS X-Ray, query Fluent Bit logs in CloudWatch Logs, inspect Container Insights metrics, or use Amazon Managed Grafana with Prometheus recording and alerting rules.

## CloudWatch on EKS

<a id="single-eks-cluster-aws-native-observability-accelerator"></a>

![CloudWatch on a new EKS cluster][native-architecture]

## Prometheus and Grafana on EKS

<a id="single-eks-cluster-open-source-observability-accelerator"></a>

![Prometheus and Grafana on a new EKS cluster][oss-architecture]

## Patterns

The [pattern explorer][pattern-explorer] links each stack to its walkthrough. Each of the 17 CDK stacks uses its guide title in the CloudFormation description. Workload guides use the stack named in their walkthrough. CDK entry points live in `bin/`, and the underlying constructs are in the [lib directory](https://github.com/aws-observability/cdk-aws-observability-accelerator/tree/main/lib).

## Usage

Before proceeding, make sure [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) is installed on your machine.

Install [Node.js 24 with npm](https://nodejs.org/en/download/), Git and GNU Make. The repository's lockfile selects the CDK CLI and library versions. Browsing the website and using the local pattern advisor do not require AWS credentials.

### Upgrading from v1.9

New clusters default to Kubernetes 1.35 with EKS Blueprints 1.19.0. For a cluster previously **created** by the accelerator, pin the deployed minor before the first v1.10 deployment. Patterns that **import** a cluster read its version from EKS and leave control-plane upgrades to its owner.

1. Read the current version with `aws eks describe-cluster --name "$CLUSTER_NAME" --query cluster.version --output text` in the target account and Region. The v1.9 templates typically selected 1.33, or 1.29 on Fargate. EKS may already have upgraded the cluster.
2. Set `"eks.version": "1.33"` under `context` in `cdk.json`, substituting the version you just read. Use quoted strings to preserve minors such as `1.30`. Run `make pattern <pattern-name> diff`. Review node group replacements and chart migrations in the release notes, then deploy the pinned version with `make pattern <pattern-name> deploy`. For a one-off diff you can also pass the pin on the command line, for example `npx cdk --app 'npx ts-node bin/single-new-eks-cluster.ts' diff -c eks.version=1.33`. [v1.10.0 upgrade notes][v1.10.0-notes]
3. Raise the pin **one minor per deployment**. From 1.33, deploy 1.34, check the EKS update, nodes, add-ons and workloads, then repeat for 1.35. From an older Fargate minor, follow every intermediate version EKS offers in your Region. Check the upgrade insights and node or Fargate pod versions before each step. [EKS cluster upgrades](https://docs.aws.amazon.com/eks/latest/userguide/update-cluster.html)

The open-source, cost-monitoring, Graviton, GPU and Inferentia patterns replace their AL2 managed node group with AL2023. Before the pinned deployment, provision temporary capacity, drain the AL2 nodes respecting disruption budgets, and set `eks.nodegroup.name` to a new, unused group name. Keep that name in subsequent deployments. The release notes include the migration sequence and the Kubecost saved-report backup step. [Node group and chart migrations][v1.10.0-notes]

Automatically versioned EKS managed add-ons use the EKS-recommended default build for the cluster version and Region. To request the newest compatible build, pass `-c eks-blueprints:core-addon-version-selection=latest` to CDK.

## Workstation Setup Options

### DevContainer Setup

Open the checkout in [DevPod](https://devpod.sh/) or a compatible dev container client using `.devcontainer/devcontainer.json`. The configuration selects Node.js 24, the AWS CLI and the CDK CLI. Run the npm and Make commands in [Repo setup](#repo-setup) from the checkout root inside the container.

### Ubuntu Setup

Install Git and GNU Make. Install Node.js 24 using the [Node.js download instructions](https://nodejs.org/en/download/), then verify your tools.

```bash
sudo apt update
sudo apt install git make
node --version
npm --version
```

Continue with [Repo setup](#repo-setup).

### Mac Setup

Install GNU Make and Node.js 24 with Homebrew. Node.js includes npm.

```sh
brew install make node@24
export PATH="$(brew --prefix node@24)/bin:$PATH"
node --version
npm --version
```

## Repo setup

Clone the repository, enter the checkout and install its locked dependencies. If you use nvm, run `nvm install` in the checkout first to select the version in `.nvmrc`.

```sh
git clone https://github.com/aws-observability/cdk-aws-observability-accelerator.git
cd cdk-aws-observability-accelerator
npm ci
npm run build
make list
```

`make list` prints the available CDK entry points from `bin/`. To choose a pattern with your assistant, install the [pattern advisor][advisor-guide] and use the prompt in the selected guide. The advisor has its own npm dependencies.

For deployment, configure the AWS CLI for the target account and Region. Follow the chosen pattern's prerequisites, bootstrap the environment if needed and review the diff. These commands use the open-source EKS pattern as an example.

```sh
aws sts get-caller-identity
npx cdk bootstrap
make pattern single-new-eks-opensource-observability diff
make pattern single-new-eks-opensource-observability deploy
```

The pattern guide includes verification and teardown. Contributors can fork the repository and open a pull request from their fork.

## Developer Flow

### Modifications

All files are compiled to the dist folder including `lib` and `bin` directories. For iterative development (e.g. if you make a change to any of the patterns) make sure to run compile:

```bash
make compile
```

The `compile` command is optimized to build only modified files and is fast.

### New Patterns

To create a new pattern, please follow these steps:

1. Under lib create a folder for your pattern, such as `<pattern-name>-pattern`. If you plan to create a set of patterns that represent a particular subdomain, e.g. `security` or `hardening`, please create an issue to discuss it first. If approved, you will be able to create a folder with your subdomain name and group your pattern constructs under it.
2. Blueprints generally don't require a specific class, however we use a convention of wrapping each pattern in a plain class like `<Pattern-Name>Pattern`. This class is generally placed in `index.ts` under your pattern folder.
3. Once the pattern implementation is ready, you need to include it in the list of the patterns by creating a file `bin/<pattern-name>.ts`. The implementation of this file is very light, and it is done to allow patterns to run independently.

Example simple synchronous pattern:

```typescript
import SingleNewEksOpenSourceobservabilityPattern from '../lib/single-new-eks-opensource-observability-pattern';
import { configureApp } from '../lib/common/construct-utils';

const app = configureApp();

new SingleNewEksOpenSourceobservabilityPattern(app, 'single-new-eks-opensource');
 // configureApp() will create app and configure loggers and perform other prep steps
```

## Security

See [CONTRIBUTING](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/CONTRIBUTING.md#security-issue-notifications) for more information.

## License

This library is licensed under the MIT-0 License. See the LICENSE file.

<!-- --8<-- [end:site-overview] -->

## Pattern directory

<details>
<summary>See the pattern directory</summary>

**Build an EKS cluster**

[AI agent traces in Langfuse](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-agentic-observability.md) · [AWS Inferentia telemetry](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-inferentia-opensource-observability.md) · [CloudWatch on EKS](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-observability.md) · [CloudWatch on EKS Auto Mode](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-automode-awsnative-observability.md) · [CloudWatch on EKS Fargate](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-fargate-observability.md) · [CloudWatch with OpenTelemetry](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-mixed-observability.md) · [Cost allocation with Kubecost](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-cost-monitoring-ingress-observability.md) · [EKS cluster starter](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-cluster.md) · [Grafana on AWS Graviton](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-graviton-opensource-observability.md) · [Grafana on EKS Auto Mode](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-automode-opensource-observability.md) · [Grafana on EKS Fargate](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-fargate-opensource-observability.md) · [NVIDIA GPU telemetry](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-gpu-opensource-observability.md) · [Prometheus and Grafana on EKS](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-opensource-observability.md)

**Use an existing cluster**

[Add CloudWatch to EKS](docs/patterns/existing-eks-observability-accelerators/existing-eks-awsnative-observability.md) · [Add CloudWatch with OpenTelemetry](docs/patterns/existing-eks-observability-accelerators/existing-eks-mixed-observability.md) · [Add Prometheus and Grafana to EKS](docs/patterns/existing-eks-observability-accelerators/existing-eks-opensource-observability.md)

**Operate across accounts**

[Cross-account EKS observability](docs/patterns/multi-new-eks-observability-accelerators/multi-acc-new-eks-mixed-observability.md)

**Extend a stack**

[ADOT Collector health](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-adotmetrics-collection-opensource-observability.md) · [ADOT Collector health on existing EKS](docs/patterns/existing-eks-observability-accelerators/existing-eks-adotmetrics-collection-observability.md) · [AI agent sessions in CloudWatch Omni](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-agentic-omni-sessions.md) · [API server metrics on existing EKS](docs/patterns/existing-eks-observability-accelerators/existing-eks-apiserver-observability.md) · [Container logs with ADOT](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-container-logs-opensource-observability.md) · [EKS service onboarding to CloudWatch Omni](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-omni-onboarding.md) · [Istio mesh telemetry](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-istio-opensource-observability.md) · [JVM metrics with JMX](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-java-opensource-observability.md) · [Kubernetes API server metrics](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-apiserver-opensource-observability.md) · [NGINX metrics on existing EKS](docs/patterns/existing-eks-observability-accelerators/existing-eks-nginx-observability.md) · [NGINX traffic metrics](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-nginx-opensource-observability.md) · [Pod-to-pod flows with Network Flow Monitor](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-network-flow-monitor.md)

**Turn on an opt-in feature**

OTel Container Insights on [CloudWatch on EKS](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-observability.md#opentelemetry-container-insights-opt-in), [CloudWatch on EKS Auto Mode](docs/patterns/single-new-eks-observability-accelerators/single-new-eks-automode-awsnative-observability.md#opentelemetry-container-insights-opt-in) and [Add CloudWatch to EKS](docs/patterns/existing-eks-observability-accelerators/existing-eks-awsnative-observability.md#opentelemetry-container-insights-opt-in)

</details>

[v1.10.0-notes]: docs/releases/v1.10.0.md
[v1.11.0-notes]: docs/releases/v1.11.0.md
[agentic-guide]: docs/patterns/single-new-eks-observability-accelerators/single-new-eks-agentic-observability.md
[sessions-guide]: docs/patterns/single-new-eks-observability-accelerators/single-new-eks-agentic-omni-sessions.md
[omni-guide]: docs/patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-omni-onboarding.md
[nfm-guide]: docs/patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-network-flow-monitor.md
[otel-guide]: docs/patterns/single-new-eks-observability-accelerators/single-new-eks-awsnative-observability.md#opentelemetry-container-insights-opt-in
[langfuse-trace]: docs/patterns/images/agentic-observability/langfuse-trace-bedrock.png
[explorer-preview]: docs/images/pattern-explorer.webp
[pattern-explorer]: https://aws-observability.github.io/cdk-aws-observability-accelerator/
[advisor-guide]: https://aws-observability.github.io/cdk-aws-observability-accelerator/pattern-advisor/

[native-architecture]: docs/images/architecture/single-new-eks-awsnative-observability.svg
[oss-architecture]: docs/images/architecture/single-new-eks-opensource-observability.svg
[pattern-guides]: https://aws-observability.github.io/cdk-aws-observability-accelerator/patterns/
