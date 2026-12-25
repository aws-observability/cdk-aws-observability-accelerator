import { readFileSync } from 'node:fs';
import { EksBlueprint, HelmAddOn } from '@aws-quickstart/eks-blueprints';
import { CoreAddOn } from '@aws-quickstart/eks-blueprints/dist/addons/core-addon';
import * as importedCluster from '@aws-quickstart/eks-blueprints/dist/cluster-providers/import-cluster-provider';
import * as yaml from '@aws-quickstart/eks-blueprints/dist/utils/yaml-utils';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Vpc } from 'aws-cdk-lib/aws-ec2';
import ExistingNativePattern from '../lib/existing-eks-awsnative-observability-pattern';
import NativePattern from '../lib/single-new-eks-awsnative-observability-pattern';
import { BACKEND, DEFAULT_ADDON_VERSION, FRONTEND, TRAFFIC } from '../lib/common/omni-sample-app-addon';

const ADDON_VERSION = 'v8.0.0-eksbuild.1';
const enabled = { enabled: true, cloudWatchAddOnVersion: ADDON_VERSION };

beforeAll(() => {
    HelmAddOn.validateHelmVersions = false;
    jest.spyOn(CoreAddOn.prototype, 'provideVersion').mockImplementation(async function (this: CoreAddOn, version) {
        return this.provideDefaultAutoVersion(version);
    });
    jest.spyOn(yaml, 'loadExternalYaml').mockReturnValue([
        { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'vendor-manifest-fixture' } }
    ]);
});

afterAll(() => jest.restoreAllMocks());

async function synthesizeNative(overrides: Record<string, unknown> = {}): Promise<Template> {
    const context = { ...JSON.parse(readFileSync('cdk.json', 'utf8')).context, ...overrides };
    const app = new App({ context, autoSynth: false });
    new NativePattern(app, 'test');
    const stack = app.node.findChild('test-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    return Template.fromStack(stack);
}

/** Every Kubernetes object the template applies, parsed from the serialized manifests. */
function kubernetesObjects(template: Template): Record<string, any>[] {
    return Object.values(template.findResources('Custom::AWSCDK-EKS-KubernetesResource')).flatMap(resource => {
        const manifest = resource.Properties.Manifest;
        const json = typeof manifest === 'string' ? manifest :
            manifest['Fn::Join'][1].map((part: unknown) => typeof part === 'string' ? part : 'resolved-value').join('');
        return JSON.parse(json);
    });
}

function cloudWatchAddOn(template: Template) {
    const addons = template.findResources('AWS::EKS::Addon', { Properties: { AddonName: 'amazon-cloudwatch-observability' } });
    expect(Object.keys(addons)).toHaveLength(1);
    return Object.values(addons)[0];
}

function env(container: { env: { name: string, value?: string }[] }) {
    return Object.fromEntries(container.env.map(entry => [entry.name, entry.value]));
}

test('the native pattern is unchanged when Omni onboarding is absent or disabled', async () => {
    const absent = await synthesizeNative();
    const disabled = await synthesizeNative({ omniOnboarding: { enabled: false, namespace: 'ignored' } });
    expect(disabled.toJSON()).toEqual(absent.toJSON());
    expect(cloudWatchAddOn(absent).Properties.ConfigurationValues).toBe('{}');
    expect(kubernetesObjects(absent).filter(object => object.metadata?.labels?.['app.kubernetes.io/part-of'] === 'omni-sample'))
        .toHaveLength(0);
});

describe('with Omni onboarding enabled', () => {
    let template: Template;
    let objects: Record<string, any>[];
    beforeAll(async () => {
        template = await synthesizeNative({ omniOnboarding: { ...enabled, environmentName: 'omni-walkthrough' } });
        objects = kubernetesObjects(template);
    });
    const find = (kind: string, name: string): Record<string, any> => {
        const found = objects.find(object => object.kind === kind && object.metadata.name === name);
        if (!found) throw new Error(`${kind}/${name} is not in the template`);
        return found;
    };

    test('the CloudWatch add-on is pinned to 8.x with OTLP on and the sample outside Auto monitor for every language', () => {
        const addon = cloudWatchAddOn(template);
        expect(addon.Properties.AddonVersion).toBe(ADDON_VERSION);
        expect(JSON.parse(addon.Properties.ConfigurationValues)).toEqual({
            otlp: { enabled: true },
            manager: { applicationSignals: { autoMonitor: { exclude: {
                java: { namespaces: ['omni-sample'] }, python: { namespaces: ['omni-sample'] },
                nodejs: { namespaces: ['omni-sample'] }, dotnet: { namespaces: ['omni-sample'] }
            } } } }
        });
    });

    test('the agent role carries the policies the OTLP endpoint needs', () => {
        template.hasResourceProperties('AWS::IAM::Role', {
            ManagedPolicyArns: Match.arrayWith([
                Match.objectLike({ 'Fn::Join': Match.arrayWith([Match.arrayWith([':iam::aws:policy/CloudWatchAgentServerPolicy']) ]) }),
                Match.objectLike({ 'Fn::Join': Match.arrayWith([Match.arrayWith([':iam::aws:policy/AWSXrayWriteOnlyAccess']) ]) })
            ])
        });
        expect(find('ServiceAccount', 'cloudwatch-agent').metadata.annotations['eks.amazonaws.com/role-arn']).toBeDefined();
    });

    test('the namespace, two Deployments and Services, and the traffic generator are applied', () => {
        find('Namespace', 'omni-sample');
        for (const name of [FRONTEND, BACKEND]) {
            expect(find('Deployment', name).metadata.namespace).toBe('omni-sample');
            expect(find('Service', name).spec.ports).toEqual([{ name: 'http', port: 8080, targetPort: 'http' }]);
        }
        const traffic = find('CronJob', TRAFFIC);
        expect(traffic.spec.concurrencyPolicy).toBe('Forbid');
        expect(traffic.spec.jobTemplate.spec.activeDeadlineSeconds).toBeLessThanOrEqual(600);
        expect(env(traffic.spec.jobTemplate.spec.template.spec.containers[0])).toMatchObject({ REQUESTS: '60' });
    });

    test('each service sends OTLP to the agent with a stable service and environment identity', () => {
        for (const name of [FRONTEND, BACKEND]) {
            const pod = find('Deployment', name).spec.template;
            expect(pod.metadata.annotations['resource.opentelemetry.io/service.name']).toBe(name);
            const values = env(pod.spec.containers[0]);
            expect(values).toMatchObject({
                OTEL_SERVICE_NAME: name,
                OTEL_EXPORTER_OTLP_ENDPOINT: 'http://cloudwatch-agent.amazon-cloudwatch.svc.cluster.local:4318',
                OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
                OTEL_LOGS_EXPORTER: 'otlp',
                OTEL_METRICS_EXPORTER: 'otlp'
            });
            expect(values).not.toHaveProperty('OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED');
            expect(values.OTEL_RESOURCE_ATTRIBUTES).toContain('service.namespace=omni-sample,deployment.environment.name=omni-walkthrough');
        }
        expect(env(find('Deployment', FRONTEND).spec.template.spec.containers[0]).BACKEND_URL)
            .toBe('http://omni-backend.omni-sample.svc.cluster.local:8080/api/item');
    });

    test('every sample container has limits, drops capabilities and needs no AWS credentials', () => {
        const pods = [find('Deployment', FRONTEND), find('Deployment', BACKEND)].map(d => d.spec.template.spec)
            .concat(find('CronJob', TRAFFIC).spec.jobTemplate.spec.template.spec);
        for (const pod of pods) {
            expect(pod.automountServiceAccountToken).toBe(false);
            expect(pod.securityContext.runAsNonRoot).toBe(true);
            for (const container of [...(pod.initContainers ?? []), ...pod.containers]) {
                expect(container.resources.limits).toEqual({ cpu: expect.any(String), memory: expect.any(String) });
                expect(container.securityContext).toMatchObject({ readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } });
            }
        }
        expect(find('ServiceAccount', 'omni-sample').metadata.annotations).toBeUndefined();
        expect(find('ConfigMap', 'omni-sample-code').data['app.py']).toContain('OpenTelemetryMiddleware');
    });
});

test('sampleApp false removes the sample but keeps the add-on settings', async () => {
    const template = await synthesizeNative({ omniOnboarding: { ...enabled, sampleApp: false } });
    expect(cloudWatchAddOn(template).Properties.AddonVersion).toBe(ADDON_VERSION);
    expect(kubernetesObjects(template).filter(object => object.metadata?.namespace === 'omni-sample')).toHaveLength(0);
});

test('Omni onboarding keeps the OTel Container Insights mode in the add-on configuration', async () => {
    const template = await synthesizeNative({ omniOnboarding: { ...enabled, sampleApp: false }, cloudWatchInsightsMode: 'otel' });
    const addon = cloudWatchAddOn(template);
    expect(addon.Properties.AddonVersion).toBe(ADDON_VERSION);
    expect(JSON.parse(addon.Properties.ConfigurationValues)).toMatchObject({
        containerInsights: { enabled: false }, otelContainerInsights: { enabled: true }, otlp: { enabled: true }
    });
});

test('the context accepts the JSON string form passed with -c and defaults the add-on build', async () => {
    const template = await synthesizeNative({ omniOnboarding: JSON.stringify({ enabled: true, namespace: 'checkout' }) });
    expect(kubernetesObjects(template).some(object => object.kind === 'Namespace' && object.metadata.name === 'checkout')).toBe(true);
    expect(cloudWatchAddOn(template).Properties.AddonVersion).toBe(DEFAULT_ADDON_VERSION);
});

test.each([
    ['an add-on build older than 8.0.0', { cloudWatchAddOnVersion: 'v5.3.1-eksbuild.1' }, /v8\.0\.0 or later/],
    ['a malformed add-on version', { cloudWatchAddOnVersion: 'latest' }, /cloudWatchAddOnVersion/],
    ['a shared namespace', { namespace: 'amazon-cloudwatch' }, /dedicated namespace/],
    ['a resource attribute separator in the environment', { environmentName: 'a,b=c' }, /environmentName/],
    ['a space in another Region', { spaceRegion: 'eu-west-1' }, /space is in eu-west-1/]
])('enabled onboarding rejects %s', async (_name, override, message) => {
    process.env.COA_AWS_REGION = 'us-east-1';
    try {
        await expect(synthesizeNative({ omniOnboarding: { ...enabled, ...override } })).rejects.toThrow(message);
    } finally {
        delete process.env.COA_AWS_REGION;
    }
});

test('the existing-cluster native pattern onboards the sample into the imported cluster', async () => {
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
        'existing.cluster.name': clusterName, 'existing.kubectl.rolename': 'kubectl-role',
        omniOnboarding: { ...enabled, spaceAccount: account, spaceRegion: region }
    } });
    await new ExistingNativePattern().buildAsync(app, 'imported');
    const stack = app.node.findChild('imported-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    const template = Template.fromStack(stack);
    expect(cloudWatchAddOn(template).Properties).toMatchObject({ ClusterName: clusterName, AddonVersion: ADDON_VERSION });
    const objects = kubernetesObjects(template);
    expect(objects.filter(object => object.kind === 'Deployment' && object.metadata.namespace === 'omni-sample')
        .map(object => object.metadata.name).sort()).toEqual([BACKEND, FRONTEND]);
    template.hasResourceProperties('Custom::AWSCDK-EKS-KubernetesResource', {
        ClusterName: clusterName, Manifest: Match.stringLikeRegexp(TRAFFIC)
    });
});
