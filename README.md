# AWS Observability Accelerator for CDK

![GitHub](https://img.shields.io/github/license/aws-observability/cdk-aws-observability-accelerator)
[![Tests](https://github.com/aws-observability/cdk-aws-observability-accelerator/actions/workflows/e2e.yaml/badge.svg)](https://github.com/aws-observability/cdk-aws-observability-accelerator/actions/workflows/e2e.yaml)
[![go-github release (latest SemVer)](https://img.shields.io/github/v/release/aws-observability/cdk-aws-observability-accelerator?sort=semver)](https://github.com/aws-observability/cdk-aws-observability-accelerator/releases)

[Find your EKS observability pattern](https://aws-observability.github.io/cdk-aws-observability-accelerator/). Describe your setup to preview a dashboard, compare CDK patterns, and get the guide and commands. Local AI assistants can use the same catalog through the [pattern advisor](https://aws-observability.github.io/cdk-aws-observability-accelerator/pattern-advisor/).

[![EKS pattern explorer with an Auto Mode request and a matching Grafana dashboard][explorer-preview]](https://aws-observability.github.io/cdk-aws-observability-accelerator/)

The AWS Observability Accelerator for CDK is a set of opinionated modules
to help you set up observability for your AWS environments with AWS Native services and AWS-managed observability services such as Amazon Managed Service for Prometheus,Amazon Managed Grafana, AWS Distro for OpenTelemetry (ADOT) and Amazon CloudWatch.

One of the fallacies of distributed computing is that observability is optional. It's a prevalent but wrong assumption. To have a reliable and changeable system, you need to have proper observability in place. And this project aims to help you.

AWS Observability Accelerator for CDK provides patterns with:

- [x] ADOT Collector monitoring
- [x] Amazon Cloudwatch dashboards
- [x] Amazon Managed Grafana Dashboards
- [x] Amazon Managed Service for Prometheus - Alerting rules
- [x] Amazon Managed Service for Prometheus - Recording rules
- [x] Cost monitoring
- [x] Curated metrics with CloudWatch Container Insights
- [x] Curated metrics with ADOT and Amazon Service for Prometheus Exporter
- [x] GPU Infrastructure and Workload monitoring
- [x] Inferentia Infrastructure and Workload monitoring
- [x] Istio Service Mesh monitoring
- [x] NGINX monitoring
- [x] Java/JMX Workload monitoring
- [x] Logs using FluentBit and ADOT Exporter
- [x] Traces collection with ADOT XRAY Exporter
- [x] Traces collection with XRAY Daemon

## Single EKS Cluster AWS Native Observability Accelerator

![AWSNative-Architecture](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/docs/images/cloud-native-arch.png?raw=true)

## Single EKS Cluster Open Source Observability Accelerator

![OpenSource-Architecture](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/docs/images/oss-architecture.png?raw=true)

## Patterns

The individual patterns can be found in the [`lib`](https://github.com/aws-observability/cdk-aws-observability-accelerator/tree/main/lib) directory.  Most of the patterns are self-explanatory, for some more complex examples please use this guide and docs/patterns directory for more information.

## Usage

Before proceeding, make sure [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) is installed on your machine.

To use this solution, you must have [Node.js](https://nodejs.org/en/) and [npm](https://docs.npmjs.com/downloading-and-installing-node-js-and-npm) installed. You will also use `make` and `brew` to simplify build and other common actions.

### Upgrading from v1.9

New clusters default to Kubernetes 1.35 with EKS Blueprints 1.19.0. For a cluster previously **created** by the accelerator, pin the deployed minor before the first v1.10 deployment. Patterns that **import** a cluster read its version from EKS and leave control-plane upgrades to its owner.

1. Read the current version with `aws eks describe-cluster --name "$CLUSTER_NAME" --query cluster.version --output text` in the target account and Region. The v1.9 templates typically selected 1.33, or 1.29 on Fargate. EKS may already have upgraded the cluster.
2. Set `"eks.version": "1.33"` under `context` in `cdk.json`, substituting the version you just read. Use quoted strings to preserve minors such as `1.30`. Run `make pattern <pattern-name> diff`. Review node group replacements and chart migrations in the release notes, then deploy the pinned version with `make pattern <pattern-name> deploy`. For a one-off diff you can also pass the pin on the command line, for example `npx cdk --app 'npx ts-node bin/single-new-eks-cluster.ts' diff -c eks.version=1.33`. [v1.10.0 upgrade notes][v1.10.0-notes]
3. Raise the pin **one minor per deployment**. From 1.33, deploy 1.34, check the EKS update, nodes, add-ons and workloads, then repeat for 1.35. From an older Fargate minor, follow every intermediate version EKS offers in your Region. Check the upgrade insights and node or Fargate pod versions before each step. [EKS cluster upgrades](https://docs.aws.amazon.com/eks/latest/userguide/update-cluster.html)

The open-source, cost-monitoring, Graviton, GPU and Inferentia patterns replace their AL2 managed node group with AL2023. Before the pinned deployment, provision temporary capacity, drain the AL2 nodes respecting disruption budgets, and set `eks.nodegroup.name` to a new, unused group name. Keep that name in subsequent deployments. The release notes include the migration sequence and the Kubecost saved-report backup step. [Node group and chart migrations][v1.10.0-notes]

Automatically versioned EKS managed add-ons use the EKS-recommended default build for the cluster version and Region. To request the newest compatible build, pass `-c eks-blueprints:core-addon-version-selection=latest` to CDK.

## Workstation Setup Options

### DevContainer Setup

Users can choose this option, if you dont want to run this solution on a mac or ubuntu machine. Please use the dev container configuration in the `.devcontainer` folder with [DevPod](https://devpod.sh/) or any other dev container environment to create a development environment with dependencies such as Node, NPM, aws-cli, aws-cdk, kubectl, helm dependencies for your local development with `cdk-aws-observability-accelerator` solution. 

### Ubuntu Setup

Follow the below steps to setup and leverage cdk-aws-observability-accelerator in your Ubuntu Linux machine.

1. **Update the package list**

Update the package list to ensure you're installing the latest versions.

```bash
sudo apt update
```

2. **Install make**

```bash
sudo apt install make
```

3. **Install Node.js and npm**

Install Node.js and npm using the NodeSource binary distributions.

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - &&\
sudo apt-get install -y nodejs
```

Note: The Node.js package from NodeSource includes npm

4. **Verify Node.js and npm Installation**

Check the installed version of Node.js:

```bash
node -v
```

The output should be `v24.x.x`.

Check the installed version of npm:

```bash
npm -v
```

Use the npm version bundled with Node.js 24.

5. Install brew on ubuntu by following instructions as detailed in [docs.brew.sh](https://docs.brew.sh/Homebrew-on-Linux)

```bash
 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Add Homebrew to your PATH

```sh
test -d ~/.linuxbrew && eval "$(~/.linuxbrew/bin/brew shellenv)"
test -d /home/linuxbrew/.linuxbrew && eval "$(/home/linuxbrew/.linux  brew/bin/brew shellenv)"
test -r ~/.bash_profile && echo "eval \"\$($(brew --prefix)/bin/brew shellenv)\"" >> ~/.bash_profile
echo "eval \"\$($(brew --prefix)/bin/brew shellenv)\"" >> ~/.profile

```

Post completing the above, continue from Step: [Repo setup](#repo-setup)

### Mac Setup:

Follow the below steps to setup and leverage `cdk-aws-observability-accelerator` in your local Mac laptop.

Install GNU Make and Node.js 24 with Homebrew. Node.js includes npm.

```sh
brew install make node@24
export PATH="$(brew --prefix node@24)/bin:$PATH"
node --version
npm --version
```

## Repo setup

1. Clone the `cdk-aws-observability-accelerator` repository

```sh
git clone https://github.com/aws-observability/cdk-aws-observability-accelerator.git
```

PS: If you are contributing to this repo, please make sure to fork the repo, add your changes and create a PR against it.

2. Once you have cloned the repo, you can open it using your favourite IDE and run the below commands to install the dependencies and build the existing patterns.

- Install project dependencies.

```text
make deps
```

- To view patterns that are available to be deployed, execute the following:

```sh
make build
```

- To list the existing CDK AWS Observability Accelerator Patterns

```text
make list
```

Note: Some patterns have a hard dependency on AWS Secrets (for example GitHub access tokens). Initially you will see errors complaining about lack of the required secrets. It is normal. At the bottom, it will show the list of patterns which can be deployed, in case the pattern you are looking for is not available, it is due to the hard dependency which can be fixed by following the docs specific to those patterns.

```ps1
To work with patterns use:
	$ make pattern <pattern-name> <list | deploy | synth | destroy>
Example:
	$ make pattern single-new-eks-opensource-observability deploy

Patterns: 

        existing-eks-awsnative-observability
        existing-eks-mixed-observability
        existing-eks-opensource-observability
        multi-acc-new-eks-mixed-observability
        single-new-eks-automode-awsnative-observability
        single-new-eks-automode-opensource-observability
        single-new-eks-awsnative-fargate-observability
        single-new-eks-awsnative-observability
        single-new-eks-cluster
        single-new-eks-cost-monitoring
        single-new-eks-fargate-opensource-observability
        single-new-eks-gpu-opensource-observability
        single-new-eks-graviton-opensource-observability
        single-new-eks-inferentia-opensource-observability
        single-new-eks-mixed-observability
        single-new-eks-opensource-observability

```

- Bootstrap your CDK environment.

```sh
npx cdk bootstrap
```

- You can then deploy a specific pattern with the following:

```sh
make pattern single-new-eks-opensource-observability deploy
```

- To access instructions for individual patterns check documentation in `docs/patterns` directory.

# Developer Flow

## Modifications

All files are compiled to the dist folder including `lib` and `bin` directories. For iterative development (e.g. if you make a change to any of the patterns) make sure to run compile:

```bash
make compile
```

The `compile` command is optimized to build only modified files and is fast.

## New Patterns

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

[v1.10.0-notes]: docs/releases/v1.10.0.md
[explorer-preview]: docs/images/pattern-explorer.webp
