import * as blueprints from '@aws-quickstart/eks-blueprints';
import { Aws, Names, Stack } from 'aws-cdk-lib';
import * as eks from 'aws-cdk-lib/aws-eks';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { AGENT_NAMESPACE, GATEWAY_NAMESPACE, LANGFUSE_NAMESPACE, LangfuseMode } from './config';
import { GATEWAY_OTLP_SECRET } from './bifrost-addon';
import { LANGFUSE_INIT_SECRET } from './langfuse-addon';

/** ClusterSecretStore that reads AWS Secrets Manager with the External Secrets Operator's identity. */
export const SECRET_STORE = 'agentic-secrets-manager';
/** Kubernetes Secret in the agent namespace with LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY. */
export const AGENT_LANGFUSE_SECRET = 'langfuse-api-keys';

export interface LangfuseCredentialsAddOnProps {
    readonly mode: LangfuseMode;
    /** Secrets Manager secret with `publicKey` and `secretKey`. Created by the stack when self-hosted. */
    readonly secretName: string;
}
