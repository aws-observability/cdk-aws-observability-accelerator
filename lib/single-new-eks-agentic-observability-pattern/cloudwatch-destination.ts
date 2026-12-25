/**
 * CloudWatch (Omni) telemetry destination for the sample agent.
 *
 * Follows "Send AI agent telemetry" for Amazon EKS:
 * https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-ai-agent-telemetry.html
 * The agent exports spans directly from the ADOT Python distribution to the X-Ray OTLP endpoint,
 * which writes them to a custom log group that this stack creates. The pod signs requests with an
 * EKS Pod Identity role that has AWSXrayWriteOnlyAccess and write access to that log group only.
 */
import * as blueprints from '@aws-quickstart/eks-blueprints';
import * as cdk from 'aws-cdk-lib';
import * as eks from 'aws-cdk-lib/aws-eks';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as xray from 'aws-cdk-lib/aws-xray';
import { Construct } from 'constructs';

export interface CloudWatchDestinationOptions {
    /** Stable `service.name`; every stage must use the same value or Omni shows separate agents. */
    readonly serviceName: string;
    /** `deployment.environment.name`, compared exactly by Omni (`prod` and `Prod` differ). */
    readonly environmentName: string;
    /** Custom spans log group. Defaults to `/agentic-observability/<serviceName>/spans`. */
    readonly logGroupName?: string;
    /** Log stream named in `x-aws-log-stream`. Defaults to the service name. */
    readonly logStreamName?: string;
    /** Retention of the spans log group in days. Defaults to 7. */
    readonly retentionDays?: number;
    /**
     * Enable Transaction Search for the whole account and Region. Off by default because it is an
     * account-wide setting; Omni needs it before spans appear under Agent traces and Agent sessions.
     */
    readonly enableTransactionSearch?: boolean;
    /** Percentage of spans indexed as trace summaries when Transaction Search is enabled. Defaults to 1. */
    readonly indexingPercentage?: number;
}

/** Characters X-Ray accepts in `x-aws-log-group`; `aws/spans` is reserved for Transaction Search. */
const LOG_GROUP_PATTERN = /^[A-Za-z0-9._/#-]{1,512}$/;
/** Resource attribute values are comma/equals separated in OTEL_RESOURCE_ATTRIBUTES. */
const ATTRIBUTE_VALUE_PATTERN = /^[A-Za-z0-9._:/-]{1,128}$/;

export interface ResolvedCloudWatchDestination {
    readonly serviceName: string;
    readonly environmentName: string;
    readonly logGroupName: string;
    readonly logStreamName: string;
    readonly retentionDays: number;
    readonly enableTransactionSearch: boolean;
    readonly indexingPercentage: number;
}

/** Apply defaults and reject values that X-Ray or the OTel environment variables cannot carry. */
export function resolveCloudWatchDestination(options: CloudWatchDestinationOptions): ResolvedCloudWatchDestination {
    for (const [name, value] of [['serviceName', options.serviceName], ['environmentName', options.environmentName]]) {
        if (!value || !ATTRIBUTE_VALUE_PATTERN.test(value)) {
            throw new Error(`agentObservability.${name} must match ${ATTRIBUTE_VALUE_PATTERN}, got '${value}'`);
        }
    }
    const logGroupName = options.logGroupName ?? `/agentic-observability/${options.serviceName}/spans`;
    if (!LOG_GROUP_PATTERN.test(logGroupName) || logGroupName === 'aws/spans') {
        throw new Error(`agentObservability.logGroupName '${logGroupName}' is not a valid custom spans log group`);
    }
    const logStreamName = options.logStreamName ?? options.serviceName;
    if (!/^[^:*,=]{1,512}$/.test(logStreamName)) {
        throw new Error(`agentObservability.logStreamName '${logStreamName}' must not contain ':', '*', ',' or '='`);
    }
    const indexingPercentage = options.indexingPercentage ?? 1;
    if (indexingPercentage < 0 || indexingPercentage > 100) {
        throw new Error('agentObservability.indexingPercentage must be between 0 and 100');
    }
    const retentionDays = options.retentionDays ?? 7;
    if (!Object.values(logs.RetentionDays).includes(retentionDays)) {
        throw new Error(`agentObservability.retentionDays ${retentionDays} is not a CloudWatch Logs retention value`);
    }
    return {
        serviceName: options.serviceName,
        environmentName: options.environmentName,
        logGroupName,
        logStreamName,
        retentionDays,
        enableTransactionSearch: options.enableTransactionSearch ?? false,
        indexingPercentage,
    };
}

/**
 * Container environment for the documented EKS path. The container must start under
 * `opentelemetry-instrument`. `AWS_GENAI_CONTENT_EXTRACTION_OPT_OUT` is left unset unless content
 * capture is requested: unset, the distribution moves GenAI content off spans into log events, and
 * `OTEL_LOGS_EXPORTER=none` drops them.
 */
export function cloudWatchAgentEnv(destination: ResolvedCloudWatchDestination, region: string, captureContent = false): Record<string, string> {
    const env: Record<string, string> = {
        TELEMETRY_DESTINATION: 'cloudwatch',
        AGENT_OBSERVABILITY_ENABLED: 'true',
        OTEL_PYTHON_DISTRO: 'aws_distro',
        OTEL_PYTHON_CONFIGURATOR: 'aws_configurator',
        OTEL_SERVICE_NAME: destination.serviceName,
        OTEL_RESOURCE_ATTRIBUTES: [
            `service.name=${destination.serviceName}`,
            `deployment.environment.name=${destination.environmentName}`,
            `aws.log.group.names=${destination.logGroupName}`,
            // Kubernetes expands $(POD_NAME) from the downward-API variable defined earlier in the
            // container env, so every span records the replica that served the turn.
            'k8s.pod.name=$(POD_NAME)',
        ].join(','),
        OTEL_EXPORTER_OTLP_TRACES_HEADERS: `x-aws-log-group=${destination.logGroupName},x-aws-log-stream=${destination.logStreamName}`,
        OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
        OTEL_TRACES_EXPORTER: 'otlp',
        OTEL_LOGS_EXPORTER: 'none',
        OTEL_METRICS_EXPORTER: 'none',
        AWS_REGION: region,
    };
    if (captureContent) {
        env.AWS_GENAI_CONTENT_EXTRACTION_OPT_OUT = 'true';
    }
    return env;
}

export interface CloudWatchDestinationProps {
    readonly destination: ResolvedCloudWatchDestination;
    readonly clusterName: string;
    readonly namespace: string;
    readonly serviceAccountName: string;
}

/** Spans log group, Pod Identity role and association for the agent's service account. */
export class CloudWatchAgentDestination extends Construct {
    readonly logGroup: logs.LogGroup;
    readonly role: iam.Role;

    constructor(scope: Construct, id: string, props: CloudWatchDestinationProps) {
        super(scope, id);
        const { destination } = props;

        // X-Ray does not create the log group; it must exist before the agent starts.
        this.logGroup = new logs.LogGroup(this, 'SpansLogGroup', {
            logGroupName: destination.logGroupName,
            retention: destination.retentionDays as logs.RetentionDays,
            removalPolicy: cdk.RemovalPolicy.DESTROY,
        });

        this.role = new iam.Role(this, 'AgentRole', {
            description: 'Lets the sample agent pods send spans to the X-Ray OTLP endpoint',
            assumedBy: new iam.SessionTagsPrincipal(new iam.ServicePrincipal('pods.eks.amazonaws.com')),
            managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('AWSXrayWriteOnlyAccess')],
        });
        const logGroupArn = cdk.Stack.of(this).formatArn({
            service: 'logs',
            resource: 'log-group',
            resourceName: destination.logGroupName,
            arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME,
        });
        // Scoped to this log group: X-Ray writes the spans with the caller's identity.
        this.role.addToPolicy(new iam.PolicyStatement({
            sid: 'WriteSpansToAgentLogGroup',
            actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
            resources: [logGroupArn, `${logGroupArn}:*`],
        }));

        const association = new eks.CfnPodIdentityAssociation(this, 'PodIdentityAssociation', {
            clusterName: props.clusterName,
            namespace: props.namespace,
            serviceAccount: props.serviceAccountName,
            roleArn: this.role.roleArn,
        });
        association.node.addDependency(this.logGroup);

        if (destination.enableTransactionSearch) {
            enableTransactionSearch(this, destination.indexingPercentage);
        }
    }
}

/**
 * Account-wide Transaction Search, following "Enabling Transaction Search using an API":
 * https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Enable-TransactionSearch.html
 * A CloudWatch Logs resource policy lets X-Ray write `aws/spans`, then AWS::XRay::TransactionSearchConfig
 * sets the indexing percentage. Deleting the stack deletes that resource, and its effect on the
 * account-wide setting is not documented, so only opt in when no one else in the account relies on it.
 */
function enableTransactionSearch(scope: Construct, indexingPercentage: number): xray.CfnTransactionSearchConfig {
    const stack = cdk.Stack.of(scope);
    const logGroupArn = (name: string) => stack.formatArn({
        service: 'logs', resource: 'log-group', resourceName: `${name}:*`, arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME,
    });
    const policy = new logs.CfnResourcePolicy(scope, 'TransactionSearchLogsPolicy', {
        policyName: `${stack.stackName}-TransactionSearch`,
        policyDocument: stack.toJsonString({
            Version: '2012-10-17',
            Statement: [{
                Sid: 'TransactionSearchXRayAccess',
                Effect: 'Allow',
                Principal: { Service: 'xray.amazonaws.com' },
                Action: 'logs:PutLogEvents',
                Resource: [logGroupArn('aws/spans'), logGroupArn('/aws/application-signals/data')],
                Condition: {
                    ArnLike: { 'aws:SourceArn': stack.formatArn({ service: 'xray', resource: '*' }) },
                    StringEquals: { 'aws:SourceAccount': stack.account },
                },
            }],
        }),
    });
    const config = new xray.CfnTransactionSearchConfig(scope, 'TransactionSearch', { indexingPercentage });
    config.addDependency(policy);
    return config;
}

export interface CloudWatchDestinationAddOnProps {
    readonly destination: ResolvedCloudWatchDestination;
    readonly namespace: string;
    readonly serviceAccountName: string;
}

/**
 * Blueprints add-on wrapper. Schedule it before the agent workload: pods get Pod Identity
 * credentials only if the association exists when they start, and the log group must exist
 * before the first export.
 */
export class CloudWatchDestinationAddOn implements blueprints.ClusterAddOn {
    id?: string;

    constructor(readonly props: CloudWatchDestinationAddOnProps) {}

    deploy(clusterInfo: blueprints.ClusterInfo): Promise<Construct> {
        const cluster = clusterInfo.cluster;
        return Promise.resolve(new CloudWatchAgentDestination(cdk.Stack.of(cluster), 'AgentCloudWatchDestination', {
            ...this.props,
            clusterName: cluster.clusterName,
        }));
    }
}
