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
