import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import {
    CloudWatchAgentDestination, cloudWatchAgentEnv, resolveCloudWatchDestination
} from '../lib/single-new-eks-agentic-observability-pattern/cloudwatch-destination';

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
        OTEL_RESOURCE_ATTRIBUTES: 'service.name=eks-sample-agent,deployment.environment.name=dev,aws.log.group.names=/agentic-observability/eks-sample-agent/spans',
        OTEL_EXPORTER_OTLP_TRACES_HEADERS: 'x-aws-log-group=/agentic-observability/eks-sample-agent/spans,x-aws-log-stream=eks-sample-agent',
        OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
        OTEL_TRACES_EXPORTER: 'otlp',
        OTEL_LOGS_EXPORTER: 'none',
        OTEL_METRICS_EXPORTER: 'none',
        AWS_REGION: 'us-west-2',
    });
    expect(env).not.toHaveProperty('AWS_GENAI_CONTENT_EXTRACTION_OPT_OUT');
});
