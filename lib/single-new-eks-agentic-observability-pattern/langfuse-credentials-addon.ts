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

/** Name of the companion secret holding the self-hosted Langfuse admin password. */
export function adminSecretName(secretName: string): string {
    return `${secretName}-admin`;
}

/** ARN patterns (with the random suffix Secrets Manager appends) the External Secrets Operator may read. */
export function langfuseSecretArns(props: LangfuseCredentialsAddOnProps, region: string, account: string): string[] {
    const arn = (name: string) => `arn:${Aws.PARTITION}:secretsmanager:${region}:${account}:secret:${name}-??????`;
    const names = props.mode === 'self-hosted' ? [props.secretName, adminSecretName(props.secretName)] : [props.secretName];
    return names.map(arn);
}

/** Least-privilege policy for the External Secrets Operator: read only the Langfuse secrets. */
export function externalSecretsPolicy(props: LangfuseCredentialsAddOnProps, region: string, account: string): iam.PolicyStatement {
    return new iam.PolicyStatement({
        sid: 'ReadLangfuseSecretsOnly',
        actions: ['secretsmanager:GetSecretValue', 'secretsmanager:DescribeSecret'],
        resources: langfuseSecretArns(props, region, account)
    });
}
