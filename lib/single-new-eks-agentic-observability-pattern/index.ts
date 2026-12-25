import * as blueprints from '@aws-quickstart/eks-blueprints';
import { ObservabilityBuilder } from '@aws-quickstart/eks-blueprints';
import { Aws } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { kubernetesVersion } from '../common/cluster-config';
import { AGENT_NAME, AgentWorkloadAddOn, FIXTURE_URL } from './agent-workload-addon';
import { BifrostAddOn } from './bifrost-addon';
import { CloudWatchDestinationAddOn, cloudWatchAgentEnv, resolveCloudWatchDestination } from './cloudwatch-destination';
import { AGENT_NAMESPACE, AgentObservabilityOptions, agentObservabilityOptions } from './config';
import { externalSecretsPolicy, LangfuseCredentialsAddOn } from './langfuse-credentials-addon';
import { ClickHouseOperatorAddOn, LangfuseAddOn, SELF_HOSTED_LANGFUSE_URL } from './langfuse-addon';

/**
 * The base every agentic pattern shares: an EKS Auto Mode cluster with the accelerator's
 * AWS-native observability add-ons and control plane logging, the same stack as the Auto Mode
 * AWS-native pattern. EKS Auto Mode runs the Pod Identity agent for the workloads.
 */
export function agenticBaseBuilder(scope: Construct, account: string, region: string): ObservabilityBuilder {
    return ObservabilityBuilder.builder({ isAutoModeCluster: true })
        .account(account)
        .region(region)
        .version(kubernetesVersion(scope))
        .clusterProvider(new blueprints.AutomodeClusterProvider({ nodePools: ['system', 'general-purpose'] }))
        .enableNativePatternAddOns()
        .enableControlPlaneLogging();
}

/** Langfuse base URL the agent and the gateway export to, or undefined when telemetry is off. */
export function langfuseBaseUrl(options: AgentObservabilityOptions): string | undefined {
    if (options.telemetryDestination !== 'langfuse') {
        return undefined;
    }
    return options.langfuse.mode === 'self-hosted' ? SELF_HOSTED_LANGFUSE_URL : options.langfuse.baseUrl!.replace(/\/+$/, '');
}

/** Langfuse: credentials always, and the in-cluster stack when self-hosted. */
export function langfuseAddOns(options: AgentObservabilityOptions, account: string, region: string): blueprints.ClusterAddOn[] {
    if (langfuseBaseUrl(options) === undefined) {
        return [];
    }
    const credentials = { mode: options.langfuse.mode, secretName: options.langfuse.secretName };
    const addOns: blueprints.ClusterAddOn[] = [
        new blueprints.addons.ExternalsSecretsAddOn({ iamPolicies: [externalSecretsPolicy(credentials, region, account)] }),
        new LangfuseCredentialsAddOn(credentials)
    ];
    if (options.langfuse.mode === 'self-hosted') {
        addOns.push(new blueprints.addons.EbsCsiDefaultStorageClassAddOn(), new ClickHouseOperatorAddOn(), new LangfuseAddOn());
    }
    return addOns;
}

/** CloudWatch (Omni): spans log group and Pod Identity role, scheduled before the agent. */
export function cloudWatchAddOns(options: AgentObservabilityOptions): blueprints.ClusterAddOn[] {
    if (options.telemetryDestination !== 'cloudwatch') {
        return [];
    }
    const destination = resolveCloudWatchDestination({ serviceName: AGENT_NAME, environmentName: options.environment, ...options.cloudWatch });
    return [new CloudWatchDestinationAddOn({ destination, namespace: AGENT_NAMESPACE, serviceAccountName: AGENT_NAME })];
}

/** Gateway and agent: the layer a pattern keeps when it only swaps the telemetry destination. */
export function agentLayerAddOns(options: AgentObservabilityOptions, region?: string): blueprints.ClusterAddOn[] {
    const baseUrl = langfuseBaseUrl(options);
    const cloudWatchEnv = options.telemetryDestination === 'cloudwatch' ? cloudWatchAgentEnv(
        resolveCloudWatchDestination({ serviceName: AGENT_NAME, environmentName: options.environment, ...options.cloudWatch }),
        region ?? Aws.REGION, options.captureContent) : undefined;
    return [
        new BifrostAddOn({
            modelMode: options.modelMode,
            bedrock: options.bedrock,
            fixtureBaseUrl: FIXTURE_URL,
            otlpTracesUrl: baseUrl ? `${baseUrl}/api/public/otel/v1/traces` : undefined,
            captureContent: options.captureContent
        }),
        new AgentWorkloadAddOn({ options, langfuseBaseUrl: baseUrl, cloudWatchEnv })
    ];
}

/**
 * Agentic observability with Langfuse: a Strands agent calls a read-only tool and a model through
 * the Bifrost gateway; the agent and Bifrost each export OTLP directly to Langfuse, and W3C trace
 * context joins their spans into one trace. With `telemetryDestination: cloudwatch` the agent instead
 * exports through the AWS Distro for OpenTelemetry to a custom spans log group for CloudWatch Omni.
 */
export default class SingleNewEksAgenticObservabilityPattern {
    constructor(scope: Construct, id: string) {
        const stackId = `${id}-observability-accelerator`;
        const account = process.env.COA_ACCOUNT_ID! || process.env.CDK_DEFAULT_ACCOUNT!;
        const region = process.env.COA_AWS_REGION! || process.env.CDK_DEFAULT_REGION!;
        const options = agentObservabilityOptions(scope);

        agenticBaseBuilder(scope, account, region)
            .addOns(...langfuseAddOns(options, account, region), ...cloudWatchAddOns(options), ...agentLayerAddOns(options, region))
            .build(scope, stackId);
    }
}
