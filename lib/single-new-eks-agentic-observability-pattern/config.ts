import { utils } from '@aws-quickstart/eks-blueprints';
import { Construct } from 'constructs';

/** Where the agent and the gateway send their traces. */
export type TelemetryDestination = 'langfuse' | 'none';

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
    /** AWS Secrets Manager secret holding `{"publicKey": "pk-lf-...", "secretKey": "sk-lf-..."}`. */
    readonly secretName: string;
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
}

export const AGENT_NAMESPACE = 'agents';
export const GATEWAY_NAMESPACE = 'llm-gateway';
export const LANGFUSE_NAMESPACE = 'langfuse';
export const DEFAULT_BEDROCK_MODEL_ID = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';
export const DEFAULT_LANGFUSE_SECRET_NAME = 'coa/agentic-observability/langfuse-api-keys';

export const defaultAgentObservabilityOptions: AgentObservabilityOptions = {
    modelMode: 'fixture',
    telemetryDestination: 'langfuse',
    captureContent: false,
    environment: 'dev',
    agentReplicas: 1,
    bedrock: { modelId: DEFAULT_BEDROCK_MODEL_ID, maxTokens: 256 },
    langfuse: { mode: 'self-hosted', secretName: DEFAULT_LANGFUSE_SECRET_NAME }
};
