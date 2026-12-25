import { patternStackProps } from '../common/construct-utils';
import { collectorStackProps } from '../common/collector-manifest';
import { cloudWatchInsightsProps } from '../common/cloudwatch-insights-mode';
// import { Construct } from 'constructs';
import { ImportClusterProvider, utils } from '@aws-quickstart/eks-blueprints';
import * as blueprints from '@aws-quickstart/eks-blueprints';
import { ObservabilityBuilder } from '@aws-quickstart/eks-blueprints';
import * as cdk from "aws-cdk-lib";
import * as eks from 'aws-cdk-lib/aws-eks';
import { omniOnboardingAddOns } from '../common/omni-sample-app-addon';

export default class ExistingEksAwsNativeObservabilityPattern {
    async buildAsync(scope: cdk.App, id: string) {
        
        const stackId = `${id}-observability-accelerator`;
        const clusterName = utils.valueFromContext(scope, "existing.cluster.name", undefined);
        const kubectlRoleName = utils.valueFromContext(scope, "existing.kubectl.rolename", undefined);

        const account = process.env.COA_ACCOUNT_ID! || process.env.CDK_DEFAULT_ACCOUNT!;
        const region = process.env.COA_AWS_REGION! || process.env.CDK_DEFAULT_REGION!;
        
        const sdkCluster = await blueprints.describeCluster(clusterName, region); // get cluster information using EKS APIs
        const vpcId = sdkCluster.resourcesVpcConfig?.vpcId;
        const version = eks.KubernetesVersion.of(sdkCluster.version!);

        /*
         * Assumes the supplied role is registered in the target cluster for kubectl access.
         */

        const importClusterProvider = new ImportClusterProvider({
            clusterName: sdkCluster.name!,
            version,
            clusterEndpoint: sdkCluster.endpoint,
            openIdConnectProvider: blueprints.getResource(context =>
                new blueprints.LookupOpenIdConnectProvider(sdkCluster.identity!.oidc!.issuer!).provide(context)),
            clusterCertificateAuthorityData: sdkCluster.certificateAuthority?.data,
            kubectlRoleArn: blueprints.getResource(context => new blueprints.LookupRoleProvider(kubectlRoleName).provide(context)).roleArn,
            clusterSecurityGroupId: sdkCluster.resourcesVpcConfig?.clusterSecurityGroupId
        });

        const addOns: Array<blueprints.ClusterAddOn> = [
            new blueprints.addons.AdotCollectorAddOn(),
            new blueprints.addons.XrayAdotAddOn()
        ];

        // The Container Insights mode is applied first so opt-in Omni onboarding can layer its settings on top.
        const insights = cloudWatchInsightsProps(scope);
        const builder = ObservabilityBuilder.builder().withCloudWatchInsightsProps(insights);
        // Opt-in Omni onboarding configures the CloudWatch add-on before the native add-ons are created.
        addOns.push(...omniOnboardingAddOns(scope, builder, account, region, insights));

        builder
            .account(account)
            .region(region)
            .version(version)
            .enableNativePatternAddOns()
            .clusterProvider(importClusterProvider)
            .resourceProvider(blueprints.GlobalResources.Vpc, new blueprints.VpcProvider(vpcId)) // this is required with import cluster provider
            .addOns(...addOns)
            .build(scope, stackId, patternStackProps('Add CloudWatch to EKS', collectorStackProps));
    }
}
