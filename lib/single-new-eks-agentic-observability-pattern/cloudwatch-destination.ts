/**
 * CloudWatch (Omni) telemetry destination for the sample agent.
 *
 * Follows "Send AI agent telemetry" for Amazon EKS:
 * https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-ai-agent-telemetry.html
 * The agent exports spans directly from the ADOT Python distribution to the X-Ray OTLP endpoint,
 * which writes them to a custom log group that this stack creates. The pod signs requests with an
 * EKS Pod Identity role that has AWSXrayWriteOnlyAccess and write access to that log group only.
 */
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
    return {
        serviceName: options.serviceName,
        environmentName: options.environmentName,
        logGroupName,
        logStreamName,
        retentionDays: options.retentionDays ?? 7,
        enableTransactionSearch: options.enableTransactionSearch ?? false,
        indexingPercentage,
    };
}
