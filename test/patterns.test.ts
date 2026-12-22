import { readFileSync } from 'node:fs';
import { EksBlueprint, HelmAddOn } from '@aws-quickstart/eks-blueprints';
import { CoreAddOn } from '@aws-quickstart/eks-blueprints/dist/addons/core-addon';
import * as importedCluster from '@aws-quickstart/eks-blueprints/dist/cluster-providers/import-cluster-provider';
import * as yaml from '@aws-quickstart/eks-blueprints/dist/utils/yaml-utils';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Vpc } from 'aws-cdk-lib/aws-ec2';
import ExistingNativePattern from '../lib/existing-eks-awsnative-observability-pattern';
import SingleNewEksPattern from '../lib/single-new-eks-cluster-pattern';
import CostMonitoringPattern from '../lib/single-new-eks-cost-monitoring-pattern';
import AutoModePattern from '../lib/single-new-eks-automode-awsnative-observability-pattern';
import OpenSourceAutoModePattern from '../lib/single-new-eks-opensource-observability-pattern/automode';
import NativeFargatePattern from '../lib/single-new-eks-awsnative-fargate-observability-construct';
import OpenSourceFargatePattern from '../lib/single-new-eks-fargate-opensource-observability-pattern';
import OpenSourcePattern from '../lib/single-new-eks-opensource-observability-pattern';
import GravitonPattern from '../lib/single-new-eks-opensource-observability-pattern/graviton-index';
import GpuPattern from '../lib/single-new-eks-opensource-observability-pattern/gpu-index';
import InferentiaPattern from '../lib/single-new-eks-opensource-observability-pattern/neuron/inferentia-index';

beforeAll(() => {
    HelmAddOn.validateHelmVersions = false;
    // Use the release's offline version map so the tests need no EKS credentials.
    jest.spyOn(CoreAddOn.prototype, 'provideVersion').mockImplementation(async function (this: CoreAddOn, version) {
        return this.provideDefaultAutoVersion(version);
    });
    // The CSI and Neuron add-ons fetch vendor manifests during construction.
    jest.spyOn(yaml, 'loadExternalYaml').mockReturnValue([
        { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'vendor-manifest-fixture' } }
    ]);
});

afterAll(() => jest.restoreAllMocks());

async function synthesize(Pattern: new (scope: App, id: string) => unknown): Promise<Template> {
    const context = JSON.parse(readFileSync('cdk.json', 'utf8')).context;
    const app = new App({ context, autoSynth: false });
    new Pattern(app, 'test');
    const stack = app.node.findChild('test-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    return Template.fromStack(stack);
}

test.each([
    ['AWS-native', NativeFargatePattern],
    ['open-source', OpenSourceFargatePattern]
] as const)('%s Fargate creates a 1.35 cluster with Fargate profiles', async (_name, Pattern) => {
    const template = await synthesize(Pattern);
    template.hasResourceProperties('Custom::AWSCDK-EKS-Cluster', { Config: { version: '1.35' } });
    template.hasResourceProperties('Custom::AWSCDK-EKS-FargateProfile', {});
    template.resourceCountIs('AWS::EKS::Nodegroup', 0);
});

test.each([
    ['standard', OpenSourcePattern, 'AL2023_x86_64_STANDARD'],
    ['Graviton', GravitonPattern, 'AL2023_ARM_64_STANDARD'],
    ['GPU', GpuPattern, 'AL2023_x86_64_NVIDIA'],
    ['Inferentia', InferentiaPattern, 'AL2023_x86_64_NEURON']
] as const)('%s creates a 1.35 cluster with its architecture-specific AMI', async (_name, Pattern, ami) => {
    const template = await synthesize(Pattern);
    template.hasResourceProperties('Custom::AWSCDK-EKS-Cluster', { Config: { version: '1.35' } });
    template.hasResourceProperties('AWS::EKS::Nodegroup', { AmiType: ami });
});

test('Auto Mode uses the release Kubernetes version and its managed node pools', async () => {
    const template = await synthesize(AutoModePattern);
    template.hasResourceProperties('AWS::EKS::Cluster', {
        Version: '1.35',
        ComputeConfig: { Enabled: true, NodePools: ['system', 'general-purpose'] }
    });
});

test('open-source Auto Mode emits the GitRepository and Kustomization APIs served by Flux', async () => {
    const template = await synthesize(OpenSourceAutoModePattern);
    const manifests = template.findResources('Custom::AWSCDK-EKS-KubernetesResource');
    const findResource = (kind: string) => Object.entries(manifests).filter(([, resource]) =>
        JSON.stringify(resource.Properties.Manifest).includes(kind + '.toolkit.fluxcd.io'));
    const repositories = findResource('source');
    const kustomizations = findResource('kustomize');
    expect(repositories).toHaveLength(1);
    expect(kustomizations).toHaveLength(1);
    const [repoId, repo] = repositories[0];
    const [, kustomization] = kustomizations[0];
    expect(JSON.parse(repo.Properties.Manifest)[0]).toMatchObject({
        apiVersion: 'source.toolkit.fluxcd.io/v1', kind: 'GitRepository',
        metadata: { name: 'grafana-dashboards', namespace: 'grafana-operator' }
    });
    const serialized = JSON.stringify(kustomization.Properties.Manifest);
    expect(serialized).toContain('kustomize.toolkit.fluxcd.io/v1');
    expect(serialized).not.toContain('v1beta2');
    expect(serialized).toContain('postBuild');
    expect(kustomization.DependsOn).toContain(repoId);
});

test('the base cluster installs the autoscaler chart for Kubernetes 1.35', async () => {
    const template = await synthesize(SingleNewEksPattern);
    template.hasResourceProperties('Custom::AWSCDK-EKS-HelmChart', { Chart: 'cluster-autoscaler', Version: '9.59.0' });
});

test('the native pattern adds X-Ray tracing to an existing Kubernetes 1.34 cluster', async () => {
    const account = '111111111111';
    const region = 'us-west-2';
    const clusterName = 'existing-cluster';
    const vpcId = 'vpc-0123456789abcdef0';
    jest.replaceProperty(process, 'env', { ...process.env, COA_ACCOUNT_ID: account, COA_AWS_REGION: region });
    jest.spyOn(importedCluster, 'describeCluster').mockResolvedValueOnce({
        name: clusterName, version: '1.34', endpoint: 'https://eks.example.com',
        identity: { oidc: { issuer: 'https://oidc.example.com/id/CLUSTER' } },
        resourcesVpcConfig: { vpcId, clusterSecurityGroupId: 'sg-0123456789abcdef0' }
    });
    jest.spyOn(Vpc, 'fromLookup').mockImplementationOnce((scope, id) =>
        Vpc.fromVpcAttributes(scope, id, { vpcId, availabilityZones: [region + 'a', region + 'b'] }));
    const app = new App({ autoSynth: false, context: {
        'existing.cluster.name': clusterName, 'existing.kubectl.rolename': 'kubectl-role'
    } });
    await new ExistingNativePattern().buildAsync(app, 'imported');
    const stack = app.node.findChild('imported-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    expect(stack.getClusterInfo().version.version).toBe('1.34');
    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::EKS::Nodegroup', 0);
    template.hasResourceProperties('AWS::EKS::Addon', { ClusterName: clusterName, AddonName: 'adot' });
    template.hasResourceProperties('Custom::AWSCDK-EKS-KubernetesResource', {
        ClusterName: clusterName, Manifest: Match.stringLikeRegexp('otel-collector-xray')
    });
});

test('Kubecost uses the existing release name, AMP workspace and IAM-backed service accounts', async () => {
    const account = '111111111111';
    const region = 'us-west-2';
    jest.replaceProperty(process, 'env', { ...process.env, CDK_DEFAULT_ACCOUNT: account, CDK_DEFAULT_REGION: region,
        COA_ACCOUNT_ID: account, COA_AWS_REGION: region });
    const app = new App({ autoSynth: false, context: {
        'parent.hostedzone.name': 'example.com',
        'dev.subzone.name': 'dev.example.com',
        [`hosted-zone:account=${account}:domainName=example.com:region=${region}`]: {
            Id: '/hostedzone/Z123456', Name: 'example.com.'
        }
    } });
    await new CostMonitoringPattern().buildAsync(app, 'cost');
    const stack = app.node.findChild('cost-observability-accelerator') as EksBlueprint;
    const template = Template.fromStack(stack);
    const charts = template.findResources('Custom::AWSCDK-EKS-HelmChart', { Properties: {
        Chart: 'cost-analyzer', Version: '2.8.7', Release: 'kubecost-cost-analyzer'
    } });
    expect(Object.keys(charts)).toHaveLength(1);
    const values = JSON.stringify(Object.values(charts)[0].Properties.Values);
    expect(values).toContain('WorkspaceId');
    expect(values).toContain('/api/v1/remote_write');
    expect(values).toContain('kubecost-cost-analyzer-amp');
    expect(values).toContain('kubecost-prometheus-server-amp');
    template.hasResourceProperties('AWS::EKS::Nodegroup', { AmiType: 'AL2023_x86_64_STANDARD' });
});
