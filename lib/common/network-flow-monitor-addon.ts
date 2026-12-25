import { addons, ClusterAddOn, ClusterInfo } from '@aws-quickstart/eks-blueprints';
import { CfnResource, Stack, Token } from 'aws-cdk-lib';
import { CfnAddon } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';

// aws-cdk-lib 2.261.0 has no L1 classes for Network Flow Monitor, so the stack
// declares the CloudFormation types from the published resource specification.
const scopeType = 'AWS::NetworkFlowMonitor::Scope';
const monitorType = 'AWS::NetworkFlowMonitor::Monitor';

/** Amazon EKS Container Network Observability requires this agent add-on version or later. */
export const minimumAgentVersion = '1.1.0';

export interface NetworkFlowMonitorOptions {
    /** Install the agent, the account scope (unless scopeArn is set) and a cluster monitor. Off by default. */
    readonly enabled?: boolean;
    /**
     * An existing scope ARN. Network Flow Monitor allows one scope per account per Region,
     * so reuse the account scope when one exists. The stack never deletes a supplied scope.
     */
    readonly scopeArn?: string;
    /** `aws-network-flow-monitoring-agent` add-on version, for example v1.1.3-eksbuild.3. Defaults to auto. */
    readonly addOnVersion?: string;
    /** Monitor name. Defaults to `<cluster name>-monitor`. */
    readonly monitorName?: string;
}

/**
 * Reads the `networkFlowMonitor` context object from cdk.json, or the JSON string passed with
 * `-c networkFlowMonitor='{"enabled":true}'`.
 */
export function networkFlowMonitorOptions(scope: Construct): NetworkFlowMonitorOptions {
    const value = scope.node.tryGetContext('networkFlowMonitor');
    if (value === undefined || value === null) return { enabled: false };
    const options = typeof value === 'string' ? JSON.parse(value) : value;
    if (typeof options !== 'object' || options === null || Array.isArray(options)) {
        throw new Error('Set networkFlowMonitor to an object, for example {"enabled": true}.');
    }
    return { ...options, enabled: options.enabled === true || options.enabled === 'true' };
}

/** Rejects agent versions older than the minimum that Container Network Observability supports. */
export function checkAgentVersion(version: string): void {
    if (version === 'auto' || Token.isUnresolved(version)) return;
    const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version);
    if (!match) throw new Error(`Set networkFlowMonitor.addOnVersion to an EKS add-on version such as v1.1.3-eksbuild.3, not "${version}".`);
    const actual = match.slice(1).map(Number);
    const minimum = minimumAgentVersion.split('.').map(Number);
    const index = actual.findIndex((part, i) => part !== minimum[i]);
    if (index >= 0 && actual[index] < minimum[index]) {
        throw new Error(`The aws-network-flow-monitoring-agent add-on must be ${minimumAgentVersion} or later; got ${version}.`);
    }
}

/**
 * Turns on Amazon EKS Container Network Observability: installs the Network Flow Monitor agent
 * add-on with a Pod Identity role that has CloudWatchNetworkFlowMonitorAgentPublishPolicy,
 * creates the account scope unless one is supplied, and creates a monitor for this cluster.
 * Requires EksPodIdentityAgentAddOn in the same blueprint.
 */
export class NetworkFlowMonitorAddOn implements ClusterAddOn {
    constructor(private readonly options: NetworkFlowMonitorOptions = {}) {
        checkAgentVersion(options.addOnVersion ?? 'auto');
        if (options.scopeArn !== undefined && !Token.isUnresolved(options.scopeArn) && !/^arn:aws[a-z-]*:networkflowmonitor:/.test(options.scopeArn)) {
            throw new Error(`Set networkFlowMonitor.scopeArn to a Network Flow Monitor scope ARN, not "${options.scopeArn}".`);
        }
    }

    async deploy(clusterInfo: ClusterInfo): Promise<Construct> {
        // The upstream add-on spreads its props into the core add-on props, which accept a version.
        const agentProps = { version: this.options.addOnVersion ?? 'auto' } as addons.AwsNetworkFlowMonitorAddOnProps;
        const agent = await new addons.AwsNetworkFlowMonitorAddOn(agentProps).deploy(clusterInfo);
        const resolvedVersion = (agent as CfnAddon).addonVersion;
        if (resolvedVersion) checkAgentVersion(resolvedVersion);

        const stack = Stack.of(clusterInfo.cluster);
        const monitor = new CfnResource(stack, 'NetworkFlowMonitorClusterMonitor', {
            type: monitorType,
            properties: {
                MonitorName: this.options.monitorName ?? `${clusterInfo.cluster.clusterName}-monitor`,
                ScopeArn: this.options.scopeArn ?? this.createScope(stack),
                LocalResources: [{ Type: 'AWS::EKS::Cluster', Identifier: clusterInfo.cluster.clusterArn }],
                // Flows that end anywhere in the cluster's Region, as in the EKS IaC example.
                RemoteResources: [{ Type: 'AWS::Region', Identifier: stack.region }]
            }
        });
        // Delete the monitor before the agent so the agent stops publishing to a live monitor last.
        monitor.node.addDependency(agent);
        return monitor;
    }

    /** Creates the one scope that an account can have in a Region and returns its ARN. */
    private createScope(stack: Stack): string {
        const scope = new CfnResource(stack, 'NetworkFlowMonitorScope', {
            type: scopeType,
            properties: {
                Targets: [{
                    Region: stack.region,
                    TargetIdentifier: { TargetType: 'ACCOUNT', TargetId: { AccountId: stack.account } }
                }]
            }
        });
        return scope.getAtt('ScopeArn').toString();
    }
}
