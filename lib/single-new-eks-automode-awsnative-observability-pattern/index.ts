import { patternStackProps } from '../common/construct-utils';
import { kubernetesVersion } from '../common/cluster-config';
import { cloudWatchInsightsProps } from '../common/cloudwatch-insights-mode';
import { Construct } from 'constructs';
import * as blueprints from '@aws-quickstart/eks-blueprints';
import { ObservabilityBuilder } from '@aws-quickstart/eks-blueprints';

export default class SingleNewEksAutoModeAWSNativeObservabilityPattern {
    constructor(scope: Construct, id: string) {

        const stackId = `${id}-observability-accelerator`;
        const account = process.env.COA_ACCOUNT_ID! || process.env.CDK_DEFAULT_ACCOUNT!;
        const region = process.env.COA_AWS_REGION! || process.env.CDK_DEFAULT_REGION!;

        const cluster = new blueprints.AutomodeClusterProvider({
            nodePools: ['system', 'general-purpose']
        });


        ObservabilityBuilder.builder({ isAutoModeCluster: true })
            .account(account)
            .region(region)
            .version(kubernetesVersion(scope))
            .clusterProvider(cluster)
            .withCloudWatchInsightsProps(cloudWatchInsightsProps(scope))
            .enableNativePatternAddOns()
            .enableControlPlaneLogging()
            .build(scope, stackId, patternStackProps('CloudWatch on EKS Auto Mode'));
    }
}
