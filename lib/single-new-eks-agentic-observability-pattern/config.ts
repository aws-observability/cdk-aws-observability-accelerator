import { utils } from '@aws-quickstart/eks-blueprints';
import { Construct } from 'constructs';

/** Where the agent and the gateway send their traces. */
export type TelemetryDestination = 'langfuse' | 'cloudwatch' | 'none';

/** `fixture` routes the gateway to the deterministic fixture model; `bifrost` routes it to Amazon Bedrock. */
export type ModelMode = 'fixture' | 'bifrost';

/** `self-hosted` installs Langfuse in the cluster; `external` sends to a Langfuse project you already run. */
export type LangfuseMode = 'self-hosted' | 'external';

export interface BedrockOptions {
    /** Bedrock model or inference profile ID that Bifrost may invoke, for example a `us.` cross-Region profile. */
    readonly modelId: string;
    /** Upper bound on generated tokens per model call. */
    readonly maxTokens: number;
}

export interface LangfuseOptions {
    readonly mode: LangfuseMode;
    /** Base URL of an external Langfuse deployment (https). Ignored when self-hosted. */
    readonly baseUrl?: string;
    /**
     * AWS Secrets Manager secret holding `{"publicKey": "pk-lf-...", "secretKey": "sk-lf-..."}`.
     * Required when external; a self-hosted stack defaults to `<stack name>/langfuse-api-keys`.
     */
    readonly secretName: string;
}

/**
 * `telemetryDestination: cloudwatch`: spans go from the ADOT distribution to the X-Ray OTLP endpoint and a
 * custom spans log group, for CloudWatch Omni Agent traces and Agent sessions.
 */
export interface CloudWatchOptions {
    /** Spans log group. Defaults to `/agentic-observability/<service name>/spans`. */
    readonly logGroupName?: string;
    /** Log stream for `x-aws-log-stream`. Defaults to the service name. */
    readonly logStreamName?: string;
    /** Retention of the spans log group in days. */
    readonly retentionDays: number;
    /** Account-wide Transaction Search. Off by default; usually an account administrator enables it. */
    readonly enableTransactionSearch: boolean;
    /** Indexing percentage used only when `enableTransactionSearch` is true. */
    readonly indexingPercentage: number;
}

/** Options read from the `agentObservability` CDK context object. */
export interface AgentObservabilityOptions {
    readonly modelMode: ModelMode;
    readonly telemetryDestination: TelemetryDestination;
    /** Record prompt, response and tool bodies in spans. Off by default. */
    readonly captureContent: boolean;
    /** Value of the `deployment.environment.name` resource attribute. */
    readonly environment: string;
    readonly agentReplicas: number;
    readonly bedrock: BedrockOptions;
    readonly langfuse: LangfuseOptions;
    readonly cloudWatch: CloudWatchOptions;
}

export const AGENT_NAMESPACE = 'agents';
export const GATEWAY_NAMESPACE = 'llm-gateway';
export const LANGFUSE_NAMESPACE = 'langfuse';
export const DEFAULT_BEDROCK_MODEL_ID = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';

export const defaultAgentObservabilityOptions: AgentObservabilityOptions = {
    modelMode: 'fixture',
    telemetryDestination: 'langfuse',
    captureContent: false,
    environment: 'dev',
    agentReplicas: 1,
    bedrock: { modelId: DEFAULT_BEDROCK_MODEL_ID, maxTokens: 256 },
    langfuse: { mode: 'self-hosted', secretName: '' },
    cloudWatch: { retentionDays: 7, enableTransactionSearch: false, indexingPercentage: 1 }
};

function oneOf<T extends string>(key: string, value: unknown, allowed: readonly T[]): T {
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
        throw new Error(`agentObservability.${key} must be one of ${allowed.join(', ')}; got ${JSON.stringify(value)}.`);
    }
    return value as T;
}

function boundedInteger(key: string, value: unknown, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw new Error(`agentObservability.${key} must be an integer from ${min} to ${max}; got ${JSON.stringify(value)}.`);
    }
    return value;
}

/**
 * Read and validate `agentObservability` from CDK context, filling in the documented defaults.
 * `stackName` names the generated Langfuse secret so several stacks can share an account.
 */
export function agentObservabilityOptions(scope: Construct, stackName = 'agentic-observability'): AgentObservabilityOptions {
    const raw = utils.valueFromContext(scope, 'agentObservability', {}) ?? {};
    // `-c agentObservability='{...}'` arrives as a JSON string; cdk.json supplies an object.
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('agentObservability must be an object in cdk.json or -c agentObservability=\'{...}\'.');
    }
    const defaults = defaultAgentObservabilityOptions;
    const bedrock = { ...defaults.bedrock, ...(parsed.bedrock ?? {}) };
    const langfuse = { ...defaults.langfuse, ...(parsed.langfuse ?? {}) };
    const cloudWatch = { ...defaults.cloudWatch, ...(parsed.cloudWatch ?? {}) };
    const options: AgentObservabilityOptions = {
        modelMode: oneOf('modelMode', parsed.modelMode ?? defaults.modelMode, ['fixture', 'bifrost'] as const),
        telemetryDestination: oneOf('telemetryDestination', parsed.telemetryDestination ?? defaults.telemetryDestination,
            ['langfuse', 'cloudwatch', 'none'] as const),
        captureContent: parsed.captureContent === true,
        environment: String(parsed.environment ?? defaults.environment),
        agentReplicas: boundedInteger('agentReplicas', parsed.agentReplicas ?? defaults.agentReplicas, 1, 10),
        bedrock: {
            modelId: String(bedrock.modelId),
            maxTokens: boundedInteger('bedrock.maxTokens', bedrock.maxTokens, 1, 1024)
        },
        langfuse: {
            mode: oneOf('langfuse.mode', langfuse.mode, ['self-hosted', 'external'] as const),
            baseUrl: langfuse.baseUrl,
            secretName: String(langfuse.secretName || `${stackName}/langfuse-api-keys`)
        },
        cloudWatch: {
            logGroupName: cloudWatch.logGroupName === undefined ? undefined : String(cloudWatch.logGroupName),
            logStreamName: cloudWatch.logStreamName === undefined ? undefined : String(cloudWatch.logStreamName),
            retentionDays: Number(cloudWatch.retentionDays),
            enableTransactionSearch: cloudWatch.enableTransactionSearch === true,
            indexingPercentage: Number(cloudWatch.indexingPercentage)
        }
    };
    if (!/^[a-z0-9.-]+\.[a-z0-9.:_-]+$/i.test(options.bedrock.modelId)) {
        throw new Error(`agentObservability.bedrock.modelId ${JSON.stringify(options.bedrock.modelId)} is not a Bedrock model or inference profile ID.`);
    }
    if (options.langfuse.mode === 'external' && !/^https:\/\/[^/]+/.test(options.langfuse.baseUrl ?? '')) {
        throw new Error('agentObservability.langfuse.baseUrl must be an https:// URL when langfuse.mode is external.');
    }
    if (options.langfuse.mode === 'external' && !langfuse.secretName) {
        throw new Error('agentObservability.langfuse.secretName must name the Secrets Manager secret of the external Langfuse project.');
    }
    return options;
}

const GEO_PREFIXES = ['us', 'us-gov', 'eu', 'apac', 'jp', 'au', 'ca', 'global'];

/**
 * IAM resources Bifrost needs to invoke exactly one model.
 *
 * A cross-Region inference profile (`us.anthropic...`) needs the profile ARN in the stack's
 * Region and the underlying foundation model in every Region the profile can route to.
 * A plain model ID needs only the foundation model in the stack's Region.
 */
export function bedrockResourceArns(modelId: string, partition: string, region: string, account: string): string[] {
    const [prefix, ...rest] = modelId.split('.');
    if (GEO_PREFIXES.includes(prefix) && rest.length > 1) {
        const foundationModel = rest.join('.');
        const arns = [
            `arn:${partition}:bedrock:${region}:${account}:inference-profile/${modelId}`,
            `arn:${partition}:bedrock:*::foundation-model/${foundationModel}`
        ];
        if (prefix === 'global') {
            arns.push(`arn:${partition}:bedrock:::foundation-model/${foundationModel}`);
        }
        return arns;
    }
    return [`arn:${partition}:bedrock:${region}::foundation-model/${modelId}`];
}
