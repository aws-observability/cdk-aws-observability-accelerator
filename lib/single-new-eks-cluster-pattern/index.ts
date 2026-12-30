import { patternStackProps } from '../common/construct-utils';
import { clusterAutoscaler, kubernetesVersion } from '../common/cluster-config';
import { Construct } from 'constructs';
import * as blueprints from '@aws-quickstart/eks-blueprints';
import { ObservabilityBuilder } from '@aws-quickstart/eks-blueprints';

export default class SingleNewEksPattern {
    constructor(scope: Construct, id: string) {
        const stackId = `${id}-observability-accelerator`;

        const account = process.env.COA_ACCOUNT_ID! || process.env.CDK_DEFAULT_ACCOUNT!;
        const region = process.env.COA_AWS_REGION! || process.env.CDK_DEFAULT_REGION!;
        
        const addOns: Array<blueprints.ClusterAddOn> = [
            clusterAutoscaler(scope)
        ];

        ObservabilityBuilder.builder()
            .account(account)
            .region(region)
            .version(kubernetesVersion(scope))
            .enableControlPlaneLogging()
            .addOns(...addOns)
            .build(scope, stackId, patternStackProps('EKS cluster starter'));
    }
}
