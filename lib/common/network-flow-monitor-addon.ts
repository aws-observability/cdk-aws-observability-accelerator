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
