import * as blueprints from '@aws-quickstart/eks-blueprints';
import { ObservabilityBuilder } from '@aws-quickstart/eks-blueprints';
import { Construct } from 'constructs';
import { kubernetesVersion } from '../common/cluster-config';
import { AgentWorkloadAddOn, FIXTURE_URL } from './agent-workload-addon';
import { BifrostAddOn } from './bifrost-addon';
import { AgentObservabilityOptions, agentObservabilityOptions } from './config';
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
    if (options.telemetryDestination === 'none') {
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

/** Gateway and agent: the layer a pattern keeps when it only swaps the telemetry destination. */
export function agentLayerAddOns(options: AgentObservabilityOptions): blueprints.ClusterAddOn[] {
    const baseUrl = langfuseBaseUrl(options);
    return [
        new BifrostAddOn({
            modelMode: options.modelMode,
            bedrock: options.bedrock,
            fixtureBaseUrl: FIXTURE_URL,
            otlpTracesUrl: baseUrl ? `${baseUrl}/api/public/otel/v1/traces` : undefined,
            captureContent: options.captureContent
        }),
        new AgentWorkloadAddOn({ options, langfuseBaseUrl: baseUrl })
    ];
}

/**
 * Agentic observability with Langfuse: a Strands agent calls a read-only tool and a model through
 * the Bifrost gateway; the agent and Bifrost each export OTLP directly to Langfuse, and W3C trace
 * context joins their spans into one trace.
 */
export default class SingleNewEksAgenticObservabilityPattern {
    constructor(scope: Construct, id: string) {
        const stackId = `${id}-observability-accelerator`;
        const account = process.env.COA_ACCOUNT_ID! || process.env.CDK_DEFAULT_ACCOUNT!;
        const region = process.env.COA_AWS_REGION! || process.env.CDK_DEFAULT_REGION!;
        const options = agentObservabilityOptions(scope, stackId);

        agenticBaseBuilder(scope, account, region)
            .addOns(...langfuseAddOns(options, account, region), ...agentLayerAddOns(options))
            .build(scope, stackId);
    }
}
