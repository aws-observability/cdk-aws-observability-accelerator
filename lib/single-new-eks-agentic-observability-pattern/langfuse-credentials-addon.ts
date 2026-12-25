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

interface SecretField {
    /** Key in the Kubernetes Secret (or template variable when a template is used). */
    readonly key: string;
    readonly remoteSecret: string;
    readonly property: string;
}

/** An ExternalSecret that copies JSON fields of Secrets Manager secrets into one Kubernetes Secret. */
export function externalSecret(name: string, namespace: string, fields: SecretField[], template?: Record<string, string>) {
    return {
        apiVersion: 'external-secrets.io/v1',
        kind: 'ExternalSecret',
        metadata: { name, namespace },
        spec: {
            refreshInterval: '1h',
            secretStoreRef: { name: SECRET_STORE, kind: 'ClusterSecretStore' },
            target: {
                name,
                creationPolicy: 'Owner',
                ...(template ? { template: { engineVersion: 'v2', data: template } } : {})
            },
            data: fields.map(field => ({ secretKey: field.key, remoteRef: { key: field.remoteSecret, property: field.property } }))
        }
    };
}

/** ClusterSecretStore for Secrets Manager in the stack's Region, authenticated as the operator's service account. */
export function secretStore(region: string) {
    return {
        apiVersion: 'external-secrets.io/v1',
        kind: 'ClusterSecretStore',
        metadata: { name: SECRET_STORE },
        spec: {
            provider: {
                aws: {
                    service: 'SecretsManager',
                    region,
                    auth: { jwt: { serviceAccountRef: { name: 'external-secrets-sa', namespace: 'external-secrets' } } }
                }
            }
        }
    };
}

/**
 * Langfuse only accepts secret keys that start with `sk-lf-`, and Secrets Manager cannot
 * prefix a generated value, so a self-hosted secret stores the random part as
 * `secretKeySuffix` and the ExternalSecret templates add the prefix. An external project's
 * secret stores the full `secretKey`.
 */
export function secretKeyField(mode: LangfuseMode): { property: string; prefix: string; template: string } {
    const field = mode === 'self-hosted' ? { property: 'secretKeySuffix', prefix: 'sk-lf-' } : { property: 'secretKey', prefix: '' };
    return { ...field, template: `${field.prefix}{{ .secretKey }}` };
}

/** Every Kubernetes Secret the pattern needs, as ExternalSecrets (no key material in any manifest). */
export function langfuseExternalSecrets(props: LangfuseCredentialsAddOnProps) {
    const secretKey = secretKeyField(props.mode);
    const keys: SecretField[] = [
        { key: 'publicKey', remoteSecret: props.secretName, property: 'publicKey' },
        { key: 'secretKey', remoteSecret: props.secretName, property: secretKey.property }
    ];
    const manifests = [
        externalSecret(AGENT_LANGFUSE_SECRET, AGENT_NAMESPACE, keys,
            { LANGFUSE_PUBLIC_KEY: '{{ .publicKey }}', LANGFUSE_SECRET_KEY: secretKey.template }),
        // Bifrost reads one header value: "Basic base64(publicKey:secretKey)".
        externalSecret(GATEWAY_OTLP_SECRET, GATEWAY_NAMESPACE, keys,
            { authorization: `Basic {{ printf "%s:${secretKey.prefix}%s" .publicKey .secretKey | b64enc }}` })
    ];
    if (props.mode === 'self-hosted') {
        manifests.push(externalSecret(LANGFUSE_INIT_SECRET, LANGFUSE_NAMESPACE, [
            ...keys, { key: 'adminPassword', remoteSecret: adminSecretName(props.secretName), property: 'adminPassword' }
        ], { publicKey: '{{ .publicKey }}', secretKey: secretKey.template, adminPassword: '{{ .adminPassword }}' }));
    }
    return manifests;
}

/** Namespaces the pattern owns. They are created here so every Secret exists before its workload. */
export function patternNamespaces(mode: LangfuseMode): string[] {
    return mode === 'self-hosted' ? [AGENT_NAMESPACE, GATEWAY_NAMESPACE, LANGFUSE_NAMESPACE] : [AGENT_NAMESPACE, GATEWAY_NAMESPACE];
}

/**
 * Langfuse credentials, end to end: Secrets Manager (generated when Langfuse is self-hosted,
 * referenced by name when it is external) -> External Secrets Operator -> Kubernetes Secrets
 * in the agent, gateway and Langfuse namespaces.
 */
export class LangfuseCredentialsAddOn implements blueprints.ClusterAddOn {
    id?: string;

    constructor(readonly props: LangfuseCredentialsAddOnProps) {}

    @blueprints.utils.dependable(blueprints.addons.ExternalsSecretsAddOn.name)
    deploy(clusterInfo: blueprints.ClusterInfo): Promise<Construct> {
        const cluster = clusterInfo.cluster;
        const stack = Stack.of(cluster);
        const group = new Construct(stack, 'LangfuseCredentials');
        if (this.props.mode === 'self-hosted') {
            // The public key identifies the project; only the generated secret key is sensitive.
            const suffix = Names.uniqueId(group).slice(-8).toLowerCase();
            new secretsmanager.Secret(group, 'ApiKeys', {
                secretName: this.props.secretName,
                description: 'Langfuse project API keys for the agentic observability pattern',
                generateSecretString: {
                    secretStringTemplate: JSON.stringify({ publicKey: `pk-lf-${suffix}` }),
                    generateStringKey: secretKeyField('self-hosted').property, excludePunctuation: true, passwordLength: 40
                }
            });
            new secretsmanager.Secret(group, 'AdminPassword', {
                secretName: adminSecretName(this.props.secretName),
                description: 'Initial Langfuse admin password for the agentic observability pattern',
                generateSecretString: { secretStringTemplate: '{}', generateStringKey: 'adminPassword', excludePunctuation: true, passwordLength: 24 }
            });
        }
        const namespaces = patternNamespaces(this.props.mode).map(name =>
            new eks.KubernetesManifest(group, `Namespace-${name}`, {
                cluster, overwrite: true,
                manifest: [{ apiVersion: 'v1', kind: 'Namespace', metadata: { name, labels: { 'app.kubernetes.io/part-of': 'agentic-observability' } } }]
            }));
        const store = new eks.KubernetesManifest(group, 'SecretStore', { cluster, manifest: [secretStore(stack.region)] });
        langfuseExternalSecrets(this.props).forEach((manifest, index) => {
            const resource = new eks.KubernetesManifest(group, `ExternalSecret${index}`, { cluster, manifest: [manifest] });
            resource.node.addDependency(store, ...namespaces);
        });
        return Promise.resolve(group);
    }
}
