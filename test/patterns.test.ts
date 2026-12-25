import { readFileSync } from 'node:fs';
import { EksBlueprint, HelmAddOn } from '@aws-quickstart/eks-blueprints';
import { CoreAddOn } from '@aws-quickstart/eks-blueprints/dist/addons/core-addon';
import * as importedCluster from '@aws-quickstart/eks-blueprints/dist/cluster-providers/import-cluster-provider';
import * as yaml from '@aws-quickstart/eks-blueprints/dist/utils/yaml-utils';
import { App } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { Vpc } from 'aws-cdk-lib/aws-ec2';
import ExistingNativePattern from '../lib/existing-eks-awsnative-observability-pattern';
import MixedPattern from '../lib/single-new-eks-mixed-observability-pattern';
import NativePattern from '../lib/single-new-eks-awsnative-observability-pattern';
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
import { NetworkFlowMonitorAddOn } from '../lib/common/network-flow-monitor-addon';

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

async function synthesize(Pattern: new (scope: App, id: string) => unknown, overrides: Record<string, unknown> = {}): Promise<Template> {
    const context = { ...JSON.parse(readFileSync('cdk.json', 'utf8')).context, ...overrides };
    const app = new App({ context, autoSynth: false });
    new Pattern(app, 'test');
    const stack = app.node.findChild('test-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    return Template.fromStack(stack);
}

function checkCollectors(template: Template, expectedNames: readonly string[]) {
    const resources = Object.values(template.findResources('Custom::AWSCDK-EKS-KubernetesResource'));
    const collectors = resources.flatMap(resource => {
        const manifest = resource.Properties.Manifest;
        // The AMP endpoint is a CloudFormation reference inside the serialized manifest.
        const json = typeof manifest === 'string' ? manifest :
            manifest['Fn::Join'][1].map((part: unknown) => typeof part === 'string' ? part : 'resolved-value').join('');
        return JSON.parse(json);
    }).filter(resource => resource.kind === 'OpenTelemetryCollector');
    expect(collectors.map(resource => resource.metadata.name).sort()).toEqual([...expectedNames].sort());
    for (const collector of collectors) {
        expect(collector.apiVersion).toBe('opentelemetry.io/v1beta1');
        expect(collector.spec.config).toEqual(expect.objectContaining({ receivers: expect.any(Object), service: expect.any(Object) }));
        expect(JSON.stringify(collector)).not.toContain('{{');
    }
    return collectors;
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
    const template = await synthesize(OpenSourceAutoModePattern, { 'grafana.apiKeyParameter': '/test/workspace/grafana' });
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
    template.hasResourceProperties('Custom::AWSCDK-EKS-KubernetesResource', {
        Manifest: Match.stringLikeRegexp('/test/workspace/grafana')
    });
});

test.each([
    ['default collectors', {}],
    ['combined optional scrape and log pipelines', {
        'adotcollectormetrics.pattern.enabled': true, 'adotcontainerlogs.pattern.enabled': true,
        'java.pattern.enabled': true, 'nginx.pattern.enabled': true
    }]
])('Auto Mode emits structured v1beta1 AMP and X-Ray configurations for %s', async (_name, context) => {
    const template = await synthesize(OpenSourceAutoModePattern, context as Record<string, unknown>);
    const collectors = checkCollectors(template, ['otel-collector-amp', 'otel-collector-xray']);
    const metrics = collectors.find(resource => resource.metadata.name === 'otel-collector-amp').spec.config;
    expect(metrics.service.pipelines.metrics.exporters).toContain('prometheusremotewrite');
    const traces = collectors.find(resource => resource.metadata.name === 'otel-collector-xray').spec.config;
    expect(traces.service.pipelines.traces.exporters).toContain('awsxray');
    if (Object.keys(context).length) {
        expect(metrics.service.pipelines.logs.receivers).toContain('filelog');
        const jobs = metrics.receivers.prometheus.config.scrape_configs;
        expect(jobs.filter((job: { sample_limit?: number }) => job.sample_limit === 1000).length).toBeGreaterThanOrEqual(2);
    }
});

test.each([
    ['mixed', MixedPattern, ['otel-collector-cloudwatch', 'otel-collector-xray']],
    ['AWS-native Fargate', NativeFargatePattern, ['otel-collector-cloudwatch', 'otel-collector-xray']],
    ['open-source Fargate', OpenSourceFargatePattern, ['otel-collector-amp', 'otel-collector-xray']]
] as const)('%s renders every collector with the v1beta1 schema and resolved parameters', async (_name, Pattern, collectors) => {
    const template = await synthesize(Pattern, { 'java.pattern.enabled': true, 'adotcollectormetrics.pattern.enabled': true });
    checkCollectors(template, collectors);
});

test.each([
    ['AWS-native', NativePattern],
    ['AWS-native Auto Mode', AutoModePattern]
] as const)('%s installs native CloudWatch Observability', async (_name, Pattern) => {
    const template = await synthesize(Pattern);
    template.hasResourceProperties('AWS::EKS::Addon', { AddonName: 'amazon-cloudwatch-observability' });
    checkCollectors(template, []);
});

function cloudWatchAddOn(template: Template) {
    const addOns = Object.values(template.findResources('AWS::EKS::Addon', { Properties: { AddonName: 'amazon-cloudwatch-observability' } }));
    expect(addOns).toHaveLength(1);
    const { AddonVersion, ConfigurationValues } = addOns[0].Properties;
    return { version: AddonVersion, values: JSON.parse(ConfigurationValues) };
}

const otelValues = { containerInsights: { enabled: false }, otelContainerInsights: { enabled: true } };
const dualValues = { containerInsights: { enabled: true }, otelContainerInsights: { enabled: true } };
const otelVersion = 'v8.0.0-eksbuild.1';

test('the native pattern keeps the classic CloudWatch Observability add-on by default', async () => {
    expect(cloudWatchAddOn(await synthesize(NativePattern))).toEqual({ version: 'v5.3.1-eksbuild.1', values: {} });
});

test.each([
    ['otel', otelValues],
    ['dual', dualValues]
] as const)('the native pattern publishes %s Container Insights on a pinned add-on', async (mode, values) => {
    const template = await synthesize(NativePattern, { cloudWatchInsightsMode: mode, cloudWatchInsightsAddOnVersion: otelVersion });
    expect(cloudWatchAddOn(template)).toEqual({ version: otelVersion, values });
    template.hasResourceProperties('AWS::IAM::Role', { ManagedPolicyArns: Match.arrayWith([
        Match.objectLike({ 'Fn::Join': ['', Match.arrayWith([':iam::aws:policy/CloudWatchAgentServerPolicy'])] })
    ]) });
});

test('Auto Mode can publish OTel Container Insights', async () => {
    const template = await synthesize(AutoModePattern, { cloudWatchInsightsMode: 'otel', cloudWatchInsightsAddOnVersion: otelVersion });
    expect(cloudWatchAddOn(template)).toEqual({ version: otelVersion, values: otelValues });
});

test('the base cluster installs the autoscaler chart for Kubernetes 1.35', async () => {
    const template = await synthesize(SingleNewEksPattern);
    template.hasResourceProperties('Custom::AWSCDK-EKS-HelmChart', { Chart: 'cluster-autoscaler', Version: '9.59.0' });
});

test('a pinned base cluster retains the v1.9 capacity and uses the matching autoscaler', async () => {
    const template = await synthesize(SingleNewEksPattern, { 'eks.version': '1.33' });
    template.hasResourceProperties('Custom::AWSCDK-EKS-Cluster', { Config: { version: '1.33' } });
    template.hasResourceProperties('AWS::EKS::Nodegroup', { ScalingConfig: { MinSize: 1, DesiredSize: 1 } });
    template.hasResourceProperties('Custom::AWSCDK-EKS-HelmChart', { Chart: 'cluster-autoscaler', Version: '9.51.0' });
});

test('the Fargate upgrade can begin at its deployed Kubernetes minor', async () => {
    const template = await synthesize(NativeFargatePattern, { 'eks.version': '1.29' });
    template.hasResourceProperties('Custom::AWSCDK-EKS-Cluster', { Config: { version: '1.29' } });
});

test('an open-source cluster can replace its named AL2 group and enable the pinned Istio charts', async () => {
    const template = await synthesize(OpenSourcePattern, { 'eks.nodegroup.name': 'workers-al2023', 'istio.pattern.enabled': true });
    template.hasResourceProperties('AWS::EKS::Nodegroup', {
        NodegroupName: 'workers-al2023', ScalingConfig: { MinSize: 1, DesiredSize: 2 }
    });
    for (const chart of ['base', 'istiod', 'gateway', 'cni']) {
        template.hasResourceProperties('Custom::AWSCDK-EKS-HelmChart', {
            Chart: chart, Version: '1.32.2', Repository: 'https://blob.istio.io/istio-release/charts'
        });
    }
});

test('GPU workers keep their configured capacity and pinned operator', async () => {
    const template = await synthesize(GpuPattern, { 'eks.nodegroup.name': 'gpu-al2023' });
    template.hasResourceProperties('AWS::EKS::Nodegroup', {
        NodegroupName: 'gpu-al2023', ScalingConfig: { MinSize: 2, DesiredSize: 2 }
    });
    template.hasResourceProperties('Custom::AWSCDK-EKS-HelmChart', { Chart: 'gpu-operator', Version: 'v26.3.3' });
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
        'existing.cluster.name': clusterName, 'existing.kubectl.rolename': 'kubectl-role', 'eks.version': '1.33'
    } });
    await new ExistingNativePattern().buildAsync(app, 'imported');
    const stack = app.node.findChild('imported-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    expect(stack.getClusterInfo().version.version).toBe('1.34');
    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::EKS::Nodegroup', 0);
    template.hasResourceProperties('AWS::EKS::Addon', { ClusterName: clusterName, AddonName: 'adot' });
    checkCollectors(template, ['otel-collector-xray']);
    const [certManager] = Object.keys(template.findResources('Custom::AWSCDK-EKS-HelmChart', { Properties: { Chart: 'cert-manager' } }));
    const [adot] = Object.values(template.findResources('AWS::EKS::Addon', { Properties: { AddonName: 'adot' } }));
    expect(adot.DependsOn).toContain(certManager);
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
    const [collector] = checkCollectors(template, ['otel-collector-amp']);
    expect(collector.spec.config.receivers.prometheus.config.scrape_configs).toContainEqual(expect.objectContaining({ job_name: 'kubecost' }));
    expect(collector.spec.config.service.pipelines.logs.receivers).toContain('filelog');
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

test('the existing-cluster native pattern can dual-publish Container Insights', async () => {
    const region = 'us-west-2';
    const vpcId = 'vpc-0123456789abcdef0';
    jest.replaceProperty(process, 'env', { ...process.env, COA_ACCOUNT_ID: '111111111111', COA_AWS_REGION: region });
    jest.spyOn(importedCluster, 'describeCluster').mockResolvedValueOnce({
        name: 'existing-cluster', version: '1.34', endpoint: 'https://eks.example.com',
        identity: { oidc: { issuer: 'https://oidc.example.com/id/CLUSTER' } },
        resourcesVpcConfig: { vpcId, clusterSecurityGroupId: 'sg-0123456789abcdef0' }
    });
    jest.spyOn(Vpc, 'fromLookup').mockImplementationOnce((scope, id) =>
        Vpc.fromVpcAttributes(scope, id, { vpcId, availabilityZones: [region + 'a', region + 'b'] }));
    const app = new App({ autoSynth: false, context: {
        'existing.cluster.name': 'existing-cluster', 'existing.kubectl.rolename': 'kubectl-role',
        cloudWatchInsightsMode: 'dual', cloudWatchInsightsAddOnVersion: otelVersion
    } });
    await new ExistingNativePattern().buildAsync(app, 'imported');
    const stack = app.node.findChild('imported-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::EKS::Addon', { ClusterName: 'existing-cluster', AddonName: 'amazon-cloudwatch-observability' });
    expect(cloudWatchAddOn(template)).toEqual({ version: otelVersion, values: dualValues });
});

test.each([
    [{ cloudWatchInsightsMode: 'OTel' }, /Set cloudWatchInsightsMode to one of classic, otel, dual \(received "OTel"\)/],
    [{ cloudWatchInsightsMode: 'otel', cloudWatchInsightsAddOnVersion: '8.0.0' }, /Set cloudWatchInsightsAddOnVersion to an add-on version/],
    [{ cloudWatchInsightsMode: 'dual', cloudWatchInsightsAddOnVersion: 'v6.1.9-eksbuild.1' }, /needs amazon-cloudwatch-observability 6\.2\.0 or later/]
])('the native pattern rejects the Container Insights options %j', async (context, message) => {
    await expect(synthesize(NativePattern, context)).rejects.toThrow(message);
});

test('an unpinned OTel mode reports an error when auto selects an add-on older than 6.2.0', async () => {
    // Offline, auto falls back to the Blueprints version map (v5.3.1-eksbuild.1 for Kubernetes 1.35).
    const app = new App({ autoSynth: false, context: { cloudWatchInsightsMode: 'otel' } });
    new NativePattern(app, 'test');
    const stack = app.node.findChild('test-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    expect(cloudWatchAddOn(Template.fromStack(stack)).version).toBe('v5.3.1-eksbuild.1');
    Annotations.fromStack(stack).hasError('*', Match.stringLikeRegexp('Pin cloudWatchInsightsAddOnVersion'));
});

test('the native pattern adds no Network Flow Monitor resources by default', async () => {
    const template = await synthesize(NativePattern);
    template.resourceCountIs('AWS::NetworkFlowMonitor::Scope', 0);
    template.resourceCountIs('AWS::NetworkFlowMonitor::Monitor', 0);
    template.resourceCountIs('AWS::EKS::PodIdentityAssociation', 0);
    expect(template.findResources('AWS::EKS::Addon', { Properties: { AddonName: 'aws-network-flow-monitoring-agent' } })).toEqual({});
});

test('enabling Network Flow Monitor installs the agent with Pod Identity, a scope and a cluster monitor', async () => {
    const template = await synthesize(NativePattern, { networkFlowMonitor: { enabled: true } });
    const [agentId, agent] = Object.entries(template.findResources('AWS::EKS::Addon', {
        Properties: { AddonName: 'aws-network-flow-monitoring-agent' }
    }))[0];
    const [, minor] = /^v1\.(\d+)\./.exec(agent.Properties.AddonVersion)!;
    expect(Number(minor)).toBeGreaterThanOrEqual(1);
    expect(agent.DependsOn).toContain('ekspodidentityagentaddOn');
    template.hasResourceProperties('AWS::EKS::PodIdentityAssociation', {
        Namespace: 'amazon-network-flow-monitor', ServiceAccount: 'aws-network-flow-monitor-agent-service-account'
    });
    template.hasResourceProperties('AWS::IAM::Role', {
        AssumeRolePolicyDocument: Match.objectLike({ Statement: Match.arrayWith([
            Match.objectLike({ Principal: { Service: 'pods.eks.amazonaws.com' } })
        ]) }),
        ManagedPolicyArns: [{ 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::aws:policy/CloudWatchNetworkFlowMonitorAgentPublishPolicy']] }]
    });
    template.resourceCountIs('AWS::NetworkFlowMonitor::Scope', 1);
    template.hasResourceProperties('AWS::NetworkFlowMonitor::Scope', {
        Targets: [{ Region: Match.anyValue(), TargetIdentifier: { TargetType: 'ACCOUNT', TargetId: { AccountId: Match.anyValue() } } }]
    });
    const [cluster] = Object.keys(template.findResources('Custom::AWSCDK-EKS-Cluster'));
    const [monitor] = Object.values(template.findResources('AWS::NetworkFlowMonitor::Monitor'));
    expect(monitor.Properties).toMatchObject({
        ScopeArn: { 'Fn::GetAtt': ['NetworkFlowMonitorScope', 'ScopeArn'] },
        LocalResources: [{ Type: 'AWS::EKS::Cluster', Identifier: { 'Fn::GetAtt': [cluster, 'Arn'] } }],
        RemoteResources: [{ Type: 'AWS::Region' }]
    });
    expect(monitor.DependsOn).toContain(agentId);
});

test('a supplied Network Flow Monitor scope is reused and the pinned agent version is honored', async () => {
    const scopeArn = 'arn:aws:networkflowmonitor:us-west-2:111111111111:scope/existing-scope-id';
    // The CLI passes -c values as strings, so accept the JSON form as well.
    const template = await synthesize(NativePattern, {
        networkFlowMonitor: JSON.stringify({ enabled: true, scopeArn, addOnVersion: 'v1.1.3-eksbuild.2', monitorName: 'shared-scope-monitor' })
    });
    template.resourceCountIs('AWS::NetworkFlowMonitor::Scope', 0);
    template.hasResourceProperties('AWS::NetworkFlowMonitor::Monitor', { MonitorName: 'shared-scope-monitor', ScopeArn: scopeArn });
    template.hasResourceProperties('AWS::EKS::Addon', { AddonName: 'aws-network-flow-monitoring-agent', AddonVersion: 'v1.1.3-eksbuild.2' });
});

test.each([
    [{ addOnVersion: 'v1.0.3-eksbuild.1' }, /1\.1\.0 or later/],
    [{ addOnVersion: 'latest' }, /EKS add-on version/],
    [{ scopeArn: 'existing-scope' }, /scope ARN/]
])('Network Flow Monitor rejects %j', (options, message) => {
    expect(() => new NetworkFlowMonitorAddOn(options)).toThrow(message);
});
