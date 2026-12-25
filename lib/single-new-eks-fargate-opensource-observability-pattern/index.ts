import { patternStackProps } from '../common/construct-utils';
import { ampCollector } from '../common/amp-collector';
import { collectorStackProps } from '../common/collector-manifest';
import { kubernetesVersion } from '../common/cluster-config';
import { FluxCDAddOn } from '../common/flux-addon';
import { Construct } from 'constructs';
import { utils } from '@aws-quickstart/eks-blueprints';
import * as blueprints from '@aws-quickstart/eks-blueprints';
import { GrafanaOperatorSecretAddon } from '../single-new-eks-opensource-observability-pattern/grafanaoperatorsecretaddon';
import { FluentBitConfigMap, FluentBitConfigMapProps } from './fluentbitconfigmap';
import * as amp from 'aws-cdk-lib/aws-aps';
import { ObservabilityBuilder } from '@aws-quickstart/eks-blueprints';
import * as eks from 'aws-cdk-lib/aws-eks';
import { ManagedPolicy,Role,ServicePrincipal } from "aws-cdk-lib/aws-iam";

export default class SingleNewEksFargateOpenSourceObservabilityConstruct {
    constructor(scope: Construct, id: string) {
        const stackId = `${id}-observability-accelerator`;

        const account = process.env.COA_ACCOUNT_ID! || process.env.CDK_DEFAULT_ACCOUNT!;
        const region = process.env.COA_AWS_REGION! || process.env.CDK_DEFAULT_REGION!;
        const ampWorkspaceName = process.env.COA_AMP_WORKSPACE_NAME! || 'observability-amp-Workspace';
        const ampWorkspace = blueprints.getNamedResource(ampWorkspaceName) as unknown as amp.CfnWorkspace;
        const ampEndpoint = ampWorkspace.attrPrometheusEndpoint;
        const ampWorkspaceArn = ampWorkspace.attrArn;

        const amgEndpointUrl = process.env.COA_AMG_ENDPOINT_URL;
        // All Grafana Dashboard URLs from `cdk.json`
        const fluxRepository: blueprints.FluxGitRepo = utils.valueFromContext(scope, "fluxRepository", undefined);
        fluxRepository.values!.AMG_AWS_REGION = region;
        fluxRepository.values!.AMP_ENDPOINT_URL = ampEndpoint;
        fluxRepository.values!.AMG_ENDPOINT_URL = amgEndpointUrl;

        const ampAddOnProps: blueprints.AmpAddOnProps = {
            ampPrometheusEndpoint: ampEndpoint,
            ampRules: {
                ampWorkspaceArn: ampWorkspaceArn,
                ruleFilePaths: [
                    __dirname + '/../common/resources/amp-config/alerting-rules.yml',
                    __dirname + '/../common/resources/amp-config/recording-rules.yml'
                ]
            }
        };
        ampAddOnProps.openTelemetryCollector = ampCollector(scope, stackId);

        if (utils.valueFromContext(scope, "java.pattern.enabled", false)) {
            ampAddOnProps.ampRules?.ruleFilePaths.push(
                __dirname + '/../common/resources/amp-config/java/alerting-rules.yml',
                __dirname + '/../common/resources/amp-config/java/recording-rules.yml'
            );
        }

        if (utils.valueFromContext(scope, "apiserver.pattern.enabled", false)) {
            ampAddOnProps.enableAPIServerJob = true;
            ampAddOnProps.ampRules?.ruleFilePaths.push(
                __dirname + '/../common/resources/amp-config/apiserver/recording-rules.yml'
            );
        }

        if (utils.valueFromContext(scope, "nginx.pattern.enabled", false)) {
            ampAddOnProps.ampRules?.ruleFilePaths.push(
                __dirname + '/../common/resources/amp-config/nginx/alerting-rules.yml'
            );
        }

        const fluentBitConfigMapProps = {
            awsRegion: region,
            logGroupName: "fargate-observability",
            logStreamPrefix: "from-fluent-bit-",
        } as FluentBitConfigMapProps;

        const coreDnsAddOnProps : blueprints.CoreDnsAddOnProps = {
            configurationValues: { computeType: "Fargate" }
        };
        
        Reflect.defineMetadata("ordered", true, blueprints.addons.GrafanaOperatorAddon);
        const addOns: Array<blueprints.ClusterAddOn> = [
            new blueprints.addons.VpcCniAddOn(),
            new blueprints.addons.CoreDnsAddOn("v1.10.1-eksbuild.6",coreDnsAddOnProps),
            new blueprints.addons.KubeProxyAddOn(),
            new blueprints.addons.AwsLoadBalancerControllerAddOn(),
            new blueprints.addons.CertManagerAddOn({
                installCRDs: true,
                createNamespace: true,
                namespace: "cert-manager",
                values: { webhook: { securePort: 10260 } }
            }),
            new blueprints.addons.KubeStateMetricsAddOn(),
            new blueprints.addons.MetricsServerAddOn(),
            new blueprints.addons.ExternalsSecretsAddOn({
                namespace: "external-secrets",
                values: { webhook: { port: 9443 } }
            }),
            new blueprints.addons.GrafanaOperatorAddon(),
            new FluxCDAddOn(fluxRepository),
            new GrafanaOperatorSecretAddon(),
            new blueprints.addons.AdotCollectorAddOn(),
            new blueprints.addons.XrayAdotAddOn(),
            new blueprints.addons.AmpAddOn(ampAddOnProps),
            new FluentBitConfigMap(fluentBitConfigMapProps)
        ];

        const nodeRole = new blueprints.CreateRoleProvider("blueprint-fargate-pod-role", new ServicePrincipal("eks-fargate-pods.amazonaws.com"),
            [
                ManagedPolicy.fromAwsManagedPolicyName("AmazonEKSFargatePodExecutionRolePolicy"),
                ManagedPolicy.fromAwsManagedPolicyName("CloudWatchAgentServerPolicy"),
            ]);

        const podExecutionRole = blueprints.getNamedResource("blueprint-fargate-pod-role") as Role;

        const fargateProfiles: Map<string, eks.FargateProfileOptions> = new Map([
            ["MyProfile", {
                selectors: [
                    { namespace: "cert-manager" },
                    { namespace: "opentelemetry-operator-system" },
                    { namespace: "external-secrets" },
                    { namespace: "grafana-operator" },
                    { namespace: "flux-system" }
                ],  podExecutionRole : podExecutionRole
            }],
        ]);

        // Define fargate cluster provider and pass the profile options
        const fargateClusterProvider: blueprints.FargateClusterProvider = new blueprints.FargateClusterProvider({
            fargateProfiles
        });


        ObservabilityBuilder.builder()
            .account(account)
            .region(region)
            .version(kubernetesVersion(scope))
            .clusterProvider(fargateClusterProvider)
            .resourceProvider("blueprint-fargate-pod-role", nodeRole)
            .resourceProvider(ampWorkspaceName, new blueprints.CreateAmpProvider(ampWorkspaceName, ampWorkspaceName))
            .addOns(...addOns)
            .build(scope, stackId, patternStackProps('Grafana on EKS Fargate', collectorStackProps));
    }
}