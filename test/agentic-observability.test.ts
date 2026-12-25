import { readFileSync } from 'node:fs';
import { EksBlueprint, HelmAddOn } from '@aws-quickstart/eks-blueprints';
import { CoreAddOn } from '@aws-quickstart/eks-blueprints/dist/addons/core-addon';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import AgenticPattern from '../lib/single-new-eks-agentic-observability-pattern';
import { bedrockResourceArns } from '../lib/single-new-eks-agentic-observability-pattern/config';

beforeAll(() => {
    HelmAddOn.validateHelmVersions = false;
    // Use the release's offline version map so the tests need no EKS credentials.
    jest.spyOn(CoreAddOn.prototype, 'provideVersion').mockImplementation(async function (this: CoreAddOn, version) {
        return this.provideDefaultAutoVersion(version);
    });
});

afterAll(() => jest.restoreAllMocks());

async function synthesize(agentObservability: Record<string, unknown> = {}): Promise<Template> {
    const context = { ...JSON.parse(readFileSync('cdk.json', 'utf8')).context, agentObservability };
    const app = new App({ context, autoSynth: false });
    new AgenticPattern(app, 'agentic');
    const stack = app.node.findChild('agentic-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    return Template.fromStack(stack);
}

/** Serialized JSON with CloudFormation tokens replaced by a placeholder. */
function flatten(value: unknown): string {
    if (typeof value === 'string') return value;
    const join = (value as { 'Fn::Join'?: [string, unknown[]] })['Fn::Join'];
    if (join) return join[1].map(part => typeof part === 'string' ? part : 'resolved-value').join(join[0]);
    return JSON.stringify(value);
}

function manifests(template: Template): any[] {
    return Object.values(template.findResources('Custom::AWSCDK-EKS-KubernetesResource'))
        .flatMap(resource => JSON.parse(flatten(resource.Properties.Manifest)));
}

function chartValues(template: Template, chart: string): any {
    const charts = Object.values(template.findResources('Custom::AWSCDK-EKS-HelmChart', { Properties: { Chart: chart } }));
    expect(charts).toHaveLength(1);
    return JSON.parse(flatten(charts[0].Properties.Values));
}

function find(all: any[], kind: string, name: string): any {
    const match = all.find(resource => resource.kind === kind && resource.metadata.name === name);
    expect(match).toBeDefined();
    return match;
}

describe('default fixture mode with self-hosted Langfuse', () => {
    let template: Template;
    beforeAll(async () => {
        template = await synthesize();
    });

    test('builds the Auto Mode base with the AWS-native add-ons and control plane logs', () => {
        template.hasResourceProperties('AWS::EKS::Cluster', {
            ComputeConfig: { Enabled: true, NodePools: ['system', 'general-purpose'] },
            Logging: { ClusterLogging: { EnabledTypes: Match.arrayWith([{ Type: 'api' }, { Type: 'audit' }]) } }
        });
        template.hasResourceProperties('AWS::EKS::Addon', { AddonName: 'amazon-cloudwatch-observability' });
    });

    test('keeps Application Signals auto-monitor out of the self-instrumented namespaces', () => {
        const addOn = Object.values(template.findResources('AWS::EKS::Addon'))
            .find((resource: any) => resource.Properties.AddonName === 'amazon-cloudwatch-observability') as any;
        const exclude = JSON.parse(addOn.Properties.ConfigurationValues).manager.applicationSignals.autoMonitor.exclude;
        for (const language of ['java', 'python', 'dotnet', 'nodejs']) {
            expect(exclude[language].namespaces).toEqual(['agents', 'llm-gateway', 'langfuse']);
        }
    });

    test('routes Bifrost to the fixture model only and grants it no AWS access', () => {
        const values = chartValues(template, 'bifrost');
        expect(Object.keys(values.bifrost.providers)).toEqual(['openai']);
        expect(values.bifrost.providers.openai.network_config.base_url).toBe('http://fixture-model.agents.svc.cluster.local:8000');
        expect(values.storage.persistence.enabled).toBe(false);
        expect(values.rbac.licenseCheck.create).toBe(false);
        template.resourcePropertiesCountIs('AWS::EKS::PodIdentityAssociation', { ServiceAccount: 'bifrost' }, 0);
        expect(JSON.stringify(template.toJSON())).not.toContain('bedrock:InvokeModel');
    });

    test('exports Bifrost spans to Langfuse with content off and the header from a Secret', () => {
        const values = chartValues(template, 'bifrost');
        const otel = values.bifrost.plugins.otel;
        expect(otel.enabled).toBe(true);
        expect(otel.config.collector_url).toBe('http://langfuse-web.langfuse.svc.cluster.local:3000/api/public/otel/v1/traces');
        expect(otel.config.headers.Authorization).toBe('env.LANGFUSE_OTLP_AUTHORIZATION');
        expect(otel.config.disable_content_logging).toBe(true);
        expect(values.bifrost.client.disableContentLogging).toBe(true);
        expect(values.env).toContainEqual({ name: 'LANGFUSE_OTLP_AUTHORIZATION',
            valueFrom: { secretKeyRef: { name: 'langfuse-otlp', key: 'authorization' } } });
    });
});

describe('default deployment workloads and secrets', () => {
    let template: Template;
    let all: any[];
    beforeAll(async () => {
        template = await synthesize();
        all = manifests(template);
    });

    test('runs the agent and the fixture model from the image asset with bounded resources', () => {
        for (const name of ['eks-sample-agent', 'fixture-model']) {
            const pod = find(all, 'Deployment', name).spec.template.spec;
            expect(pod.automountServiceAccountToken).toBe(false);
            for (const container of pod.containers) {
                expect(container.resources.requests).toEqual(expect.objectContaining({ cpu: expect.any(String), memory: expect.any(String) }));
                expect(container.resources.limits).toEqual(expect.objectContaining({ cpu: expect.any(String), memory: expect.any(String) }));
                expect(container.securityContext).toEqual(expect.objectContaining({ runAsNonRoot: true, allowPrivilegeEscalation: false }));
                expect(container.image).toContain('resolved-value');
            }
        }
        expect(all.filter(resource => resource.kind === 'Service').every(service => service.spec.type === 'ClusterIP')).toBe(true);
    });

    test('turns on the Auto Mode network policy controller so the gateway policy is enforced', () => {
        expect(find(all, 'ConfigMap', 'amazon-vpc-cni').data).toEqual({ 'enable-network-policy-controller': 'true' });
        expect(find(all, 'NetworkPolicy', 'bifrost-from-agents').spec.ingress[0].from[0].namespaceSelector.matchLabels)
            .toEqual({ 'kubernetes.io/metadata.name': 'agents' });
    });

    test('keeps content capture off and reads Langfuse keys from a Secret reference', () => {
        const env = find(all, 'Deployment', 'eks-sample-agent').spec.template.spec.containers[0].env;
        const byName = Object.fromEntries(env.map((item: any) => [item.name, item]));
        expect(byName.CAPTURE_CONTENT.value).toBe('false');
        expect(byName.MODEL_MODE.value).toBe('fixture');
        expect(byName.MODEL_ID.value).toBe('openai/fixture-model');
        expect(byName.TELEMETRY_DESTINATION.value).toBe('langfuse');
        expect(byName.LANGFUSE_SECRET_KEY).toEqual({ name: 'LANGFUSE_SECRET_KEY',
            valueFrom: { secretKeyRef: { name: 'langfuse-api-keys', key: 'LANGFUSE_SECRET_KEY' } } });
        expect(all.filter(resource => resource.kind === 'Secret')).toEqual([]);
    });

    test('generates the Langfuse keys in Secrets Manager and syncs them with ExternalSecrets', () => {
        template.resourceCountIs('AWS::SecretsManager::Secret', 2);
        for (const secret of Object.values(template.findResources('AWS::SecretsManager::Secret'))) {
            expect(secret.Properties.GenerateSecretString).toBeDefined();
            expect(secret.Properties.SecretString).toBeUndefined();
        }
        const externalSecrets = all.filter(resource => resource.kind === 'ExternalSecret');
        expect(externalSecrets.map(resource => `${resource.metadata.namespace}/${resource.metadata.name}`).sort())
            .toEqual(['agents/langfuse-api-keys', 'langfuse/langfuse-init', 'llm-gateway/langfuse-otlp']);
        expect(find(all, 'ClusterSecretStore', 'agentic-secrets-manager').spec.provider.aws.service).toBe('SecretsManager');
    });

    test('lets the External Secrets Operator read only the Langfuse secrets', () => {
        const policies = Object.values(template.findResources('AWS::IAM::Policy'))
            .flatMap(policy => policy.Properties.PolicyDocument.Statement)
            .filter((statement: any) => JSON.stringify(statement.Action).includes('secretsmanager:GetSecretValue'));
        expect(policies).toHaveLength(1);
        expect(policies[0].Sid).toBe('ReadLangfuseSecretsOnly');
        const resources = policies[0].Resource.map(flatten);
        expect(resources).toHaveLength(2);
        expect(resources.every((arn: string) => arn.includes(':secret:agentic-observability-accelerator/langfuse-api-keys'))).toBe(true);
    });

    test('installs the pinned Langfuse and ClickHouse operator charts on encrypted EBS storage', () => {
        template.hasResourceProperties('Custom::AWSCDK-EKS-HelmChart', { Chart: 'langfuse', Version: '2.4.1', Namespace: 'langfuse' });
        template.hasResourceProperties('Custom::AWSCDK-EKS-HelmChart', {
            Chart: 'clickhouse-operator-helm', Version: '0.0.9', Repository: 'oci://ghcr.io/clickhouse/clickhouse-operator-helm'
        });
        const values = chartValues(template, 'langfuse');
        expect(values.clickhouse.cluster.storage.className).toBe('auto-ebs-sc');
        expect(values.langfuse.features.telemetryEnabled).toBe(false);
        expect(find(all, 'StorageClass', 'auto-ebs-sc').parameters.encrypted).toBe('true');
    });
});

describe('bounded Bedrock mode', () => {
    test('gives Bifrost a Pod Identity role that can invoke only the configured inference profile', async () => {
        const template = await synthesize({ modelMode: 'bifrost', bedrock: { maxTokens: 128 } });
        template.hasResourceProperties('AWS::EKS::PodIdentityAssociation', { Namespace: 'llm-gateway', ServiceAccount: 'bifrost' });
        const statements = Object.values(template.findResources('AWS::IAM::ManagedPolicy'))
            .flatMap(policy => policy.Properties.PolicyDocument.Statement)
            .filter((statement: any) => JSON.stringify(statement.Action).includes('bedrock:'));
        expect(statements).toHaveLength(1);
        expect(statements[0].Action).toEqual(['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream']);
        const resources = statements[0].Resource.map(flatten);
        expect(resources).toEqual([
            expect.stringMatching(/:bedrock:.*:inference-profile\/us\.anthropic\.claude-haiku-4-5-20251001-v1:0$/),
            expect.stringMatching(/:bedrock:\*::foundation-model\/anthropic\.claude-haiku-4-5-20251001-v1:0$/)
        ]);
        expect(resources).not.toContain('*');
        const values = chartValues(template, 'bifrost');
        expect(Object.keys(values.bifrost.providers)).toEqual(['bedrock']);
        expect(values.bifrost.providers.bedrock.keys[0].models).toEqual(['us.anthropic.claude-haiku-4-5-20251001-v1:0']);
        const all = manifests(template);
        const env = find(all, 'Deployment', 'eks-sample-agent').spec.template.spec.containers[0].env;
        expect(env).toContainEqual({ name: 'MODEL_ID', value: 'bedrock/us.anthropic.claude-haiku-4-5-20251001-v1:0' });
        expect(env).toContainEqual({ name: 'MODEL_MAX_TOKENS', value: '128' });
        expect(all.find(resource => resource.metadata?.name === 'fixture-model')).toBeUndefined();
    });

    test('scopes plain and global model IDs to their foundation model ARNs', () => {
        expect(bedrockResourceArns('amazon.nova-micro-v1:0', 'aws', 'us-west-2', '111111111111'))
            .toEqual(['arn:aws:bedrock:us-west-2::foundation-model/amazon.nova-micro-v1:0']);
        expect(bedrockResourceArns('global.anthropic.claude-haiku-4-5-20251001-v1:0', 'aws', 'us-west-2', '111111111111'))
            .toContain('arn:aws:bedrock:::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0');
    });
});

describe('bring your own Langfuse and disabled telemetry', () => {
    test('an external Langfuse project is referenced by secret name and nothing is self-hosted', async () => {
        const template = await synthesize({ langfuse: { mode: 'external', baseUrl: 'https://cloud.langfuse.com/', secretName: 'team-a/langfuse' } });
        template.resourceCountIs('AWS::SecretsManager::Secret', 0);
        template.resourcePropertiesCountIs('Custom::AWSCDK-EKS-HelmChart', { Chart: 'langfuse' }, 0);
        const otel = chartValues(template, 'bifrost').bifrost.plugins.otel.config;
        expect(otel.collector_url).toBe('https://cloud.langfuse.com/api/public/otel/v1/traces');
        expect(otel.insecure).toBe(false);
        const all = manifests(template);
        expect(find(all, 'ExternalSecret', 'langfuse-api-keys').spec.data.map((d: any) => d.remoteRef.key)).toEqual(['team-a/langfuse', 'team-a/langfuse']);
        expect(all.find(resource => resource.metadata?.name === 'langfuse-init')).toBeUndefined();
    });

    test('telemetryDestination none deploys the agent and gateway without exporters or secrets', async () => {
        const template = await synthesize({ telemetryDestination: 'none' });
        template.resourcePropertiesCountIs('Custom::AWSCDK-EKS-HelmChart', { Chart: 'external-secrets' }, 0);
        expect(chartValues(template, 'bifrost').bifrost.plugins.otel).toEqual({ enabled: false });
        const all = manifests(template);
        expect(find(all, 'Namespace', 'agents')).toBeDefined();
        const env = find(all, 'Deployment', 'eks-sample-agent').spec.template.spec.containers[0].env;
        expect(env).toContainEqual({ name: 'TELEMETRY_DESTINATION', value: 'none' });
        expect(env.find((item: any) => item.name.startsWith('LANGFUSE_'))).toBeUndefined();
    });

    test.each([
        [{ modelMode: 'openai' }, /modelMode must be one of fixture, bifrost/],
        [{ langfuse: { mode: 'external', baseUrl: 'http://langfuse.example.com' } }, /must be an https:\/\/ URL/],
        [{ bedrock: { maxTokens: 100000 } }, /bedrock.maxTokens must be an integer from 1 to 1024/],
        [{ langfuse: { mode: 'external', baseUrl: 'https://langfuse.example.com' } }, /secretName must name the Secrets Manager secret/]
    ])('rejects invalid options %j', async (options, message) => {
        await expect(synthesize(options as Record<string, unknown>)).rejects.toThrow(message);
    });
});
