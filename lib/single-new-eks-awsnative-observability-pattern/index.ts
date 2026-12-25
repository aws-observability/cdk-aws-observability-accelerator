import { patternStackProps } from '../common/construct-utils';
import { kubernetesVersion } from '../common/cluster-config';
import { cloudWatchInsightsProps } from '../common/cloudwatch-insights-mode';
import { Construct } from 'constructs';
import * as blueprints from '@aws-quickstart/eks-blueprints';
import { ObservabilityBuilder } from '@aws-quickstart/eks-blueprints';
import { NetworkFlowMonitorAddOn, networkFlowMonitorOptions } from '../common/network-flow-monitor-addon';
import { omniOnboardingAddOns } from '../common/omni-sample-app-addon';

export default class SingleNewEksClusterAWSNativeobservabilityPattern {
    constructor(scope: Construct, id: string) {
        
        const stackId = `${id}-observability-accelerator`;
        const account = process.env.COA_ACCOUNT_ID! || process.env.CDK_DEFAULT_ACCOUNT!;
        const region = process.env.COA_AWS_REGION! || process.env.CDK_DEFAULT_REGION!;
        
        const addOns: Array<blueprints.ClusterAddOn> = [
            new blueprints.addons.XrayAddOn()
        ];

        // Opt-in pod-to-pod network observability with CloudWatch Network Flow Monitor.
        const networkFlowMonitor = networkFlowMonitorOptions(scope);
        if (networkFlowMonitor.enabled) {
            addOns.push(
                new blueprints.addons.EksPodIdentityAgentAddOn(),
                new NetworkFlowMonitorAddOn(networkFlowMonitor)
            );
        }

        // The Container Insights mode is applied first so opt-in Omni onboarding can layer its settings on top.
        const insights = cloudWatchInsightsProps(scope);
        const builder = ObservabilityBuilder.builder().withCloudWatchInsightsProps(insights);
        // Opt-in Omni onboarding configures the CloudWatch add-on before the native add-ons are created.
        addOns.push(...omniOnboardingAddOns(scope, builder, account, region, insights));

        builder
            .account(account)
            .region(region)
            .version(kubernetesVersion(scope))
            .enableNativePatternAddOns()
            .enableControlPlaneLogging()
            .addOns(...addOns)
            .build(scope, stackId, patternStackProps('CloudWatch on EKS'));
    }
}
