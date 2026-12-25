import { readFileSync } from 'node:fs';
import { EksBlueprint, HelmAddOn } from '@aws-quickstart/eks-blueprints';
import { CoreAddOn } from '@aws-quickstart/eks-blueprints/dist/addons/core-addon';
import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import {
    CloudWatchAgentDestination, cloudWatchAgentEnv, resolveCloudWatchDestination
} from '../lib/single-new-eks-agentic-observability-pattern/cloudwatch-destination';
import AgenticPattern from '../lib/single-new-eks-agentic-observability-pattern';

beforeAll(() => {
    HelmAddOn.validateHelmVersions = false;
    jest.spyOn(CoreAddOn.prototype, 'provideVersion').mockImplementation(async function (this: CoreAddOn, version) {
        return this.provideDefaultAutoVersion(version);
    });
});

afterAll(() => jest.restoreAllMocks());

async function synthesizePattern(agentObservability: Record<string, unknown>): Promise<Template> {
    const context = { ...JSON.parse(readFileSync('cdk.json', 'utf8')).context, agentObservability };
    const app = new App({ context, autoSynth: false });
    new AgenticPattern(app, 'agentic');
    const stack = app.node.findChild('agentic-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    return Template.fromStack(stack);
}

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

function destinationStack(overrides: Record<string, unknown> = {}): Template {
    const stack = new Stack(new App(), 'cw', { env: { account: '123456789012', region: 'us-west-2' } });
    new CloudWatchAgentDestination(stack, 'Destination', {
        destination: resolveCloudWatchDestination({ serviceName: 'eks-sample-agent', environmentName: 'dev', ...overrides }),
        clusterName: 'agentic',
        namespace: 'agents',
        serviceAccountName: 'sample-agent',
    });
    return Template.fromStack(stack);
}

test('the CloudWatch destination sets the documented ADOT variables for Amazon EKS', () => {
    const env = cloudWatchAgentEnv(resolveCloudWatchDestination({ serviceName: 'eks-sample-agent', environmentName: 'dev' }), 'us-west-2');
    expect(env).toEqual({
        TELEMETRY_DESTINATION: 'cloudwatch',
        AGENT_OBSERVABILITY_ENABLED: 'true',
        OTEL_PYTHON_DISTRO: 'aws_distro',
        OTEL_PYTHON_CONFIGURATOR: 'aws_configurator',
        OTEL_SERVICE_NAME: 'eks-sample-agent',
        OTEL_RESOURCE_ATTRIBUTES: 'service.name=eks-sample-agent,deployment.environment.name=dev,aws.log.group.names=/agentic-observability/eks-sample-agent/spans,k8s.pod.name=$(POD_NAME)',
        OTEL_EXPORTER_OTLP_TRACES_HEADERS: 'x-aws-log-group=/agentic-observability/eks-sample-agent/spans,x-aws-log-stream=eks-sample-agent',
        OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
        OTEL_TRACES_EXPORTER: 'otlp',
        OTEL_LOGS_EXPORTER: 'none',
        OTEL_METRICS_EXPORTER: 'none',
        AWS_REGION: 'us-west-2',
    });
    expect(env).not.toHaveProperty('AWS_GENAI_CONTENT_EXTRACTION_OPT_OUT');
});

test('the CloudWatch destination creates a retained spans log group and a scoped Pod Identity role', () => {
    const template = destinationStack();
    template.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: '/agentic-observability/eks-sample-agent/spans',
        RetentionInDays: 7,
    });
    template.hasResourceProperties('AWS::IAM::Role', {
        AssumeRolePolicyDocument: {
            Statement: [Match.objectLike({
                Action: ['sts:AssumeRole', 'sts:TagSession'],
                Principal: { Service: 'pods.eks.amazonaws.com' },
            })],
        },
        ManagedPolicyArns: [{ 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::aws:policy/AWSXrayWriteOnlyAccess']] }],
    });
    template.hasResourceProperties('AWS::IAM::Policy', {
        PolicyDocument: {
            Statement: [{
                Sid: 'WriteSpansToAgentLogGroup',
                Effect: 'Allow',
                Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
                Resource: [
                    { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':logs:us-west-2:123456789012:log-group:/agentic-observability/eks-sample-agent/spans']] },
                    { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':logs:us-west-2:123456789012:log-group:/agentic-observability/eks-sample-agent/spans:*']] },
                ],
            }],
        },
    });
    template.hasResourceProperties('AWS::EKS::PodIdentityAssociation', {
        ClusterName: 'agentic', Namespace: 'agents', ServiceAccount: 'sample-agent',
    });
    template.resourceCountIs('AWS::XRay::TransactionSearchConfig', 0);
    template.resourceCountIs('AWS::Logs::ResourcePolicy', 0);
});

test('Transaction Search is created only on request with the documented logs resource policy', () => {
    const template = destinationStack({ enableTransactionSearch: true, indexingPercentage: 5 });
    template.hasResourceProperties('AWS::XRay::TransactionSearchConfig', { IndexingPercentage: 5 });
    const policy = Object.values(template.findResources('AWS::Logs::ResourcePolicy'))[0];
    const document = JSON.stringify(policy.Properties.PolicyDocument);
    expect(document).toContain('xray.amazonaws.com');
    expect(document).toContain('log-group:aws/spans:*');
    expect(document).toContain('log-group:/aws/application-signals/data:*');
    const config = Object.values(template.findResources('AWS::XRay::TransactionSearchConfig'))[0];
    expect(config.DependsOn).toHaveLength(1);
});

test.each([
    [{ logGroupName: 'aws/spans' }, /not a valid custom spans log group/],
    [{ logGroupName: 'has space' }, /not a valid custom spans log group/],
    [{ environmentName: 'prod,stage=1' }, /environmentName/],
    [{ logStreamName: 'a:b' }, /logStreamName/],
    [{ indexingPercentage: 101 }, /indexingPercentage/],
    [{ retentionDays: 10 }, /retentionDays/],
])('invalid CloudWatch destination options are rejected: %j', (overrides, message) => {
    expect(() => resolveCloudWatchDestination({ serviceName: 'eks-sample-agent', environmentName: 'dev', ...overrides })).toThrow(message);
});
