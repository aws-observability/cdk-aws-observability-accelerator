import * as blueprints from '@aws-quickstart/eks-blueprints';
import { Stack } from 'aws-cdk-lib';
import * as ecrAssets from 'aws-cdk-lib/aws-ecr-assets';
import * as eks from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import * as path from 'path';
import { AGENT_NAMESPACE, AgentObservabilityOptions, GATEWAY_NAMESPACE } from './config';
import { FIXTURE_MODEL_ID } from './bifrost-addon';
import { AGENT_LANGFUSE_SECRET } from './langfuse-credentials-addon';

export const AGENT_NAME = 'eks-sample-agent';
export const AGENT_PORT = 8080;
export const FIXTURE_NAME = 'fixture-model';
export const FIXTURE_PORT = 8000;
export const GATEWAY_URL = `http://bifrost.${GATEWAY_NAMESPACE}.svc.cluster.local:8080`;
export const FIXTURE_URL = `http://${FIXTURE_NAME}.${AGENT_NAMESPACE}.svc.cluster.local:${FIXTURE_PORT}`;
/** Directory with the agent's Dockerfile, source and tests. */
export const AGENT_SOURCE_DIR = path.join(__dirname, 'agent');

export interface AgentWorkloadProps {
    readonly options: AgentObservabilityOptions;
    /** Base URL the agent exports OTLP to (Langfuse), when telemetry is enabled. */
    readonly langfuseBaseUrl?: string;
}

/** Model ID the agent requests from Bifrost (`provider/model`). */
export function gatewayModelId(options: AgentObservabilityOptions): string {
    return options.modelMode === 'fixture' ? `openai/${FIXTURE_MODEL_ID}` : `bedrock/${options.bedrock.modelId}`;
}

const restricted = {
    allowPrivilegeEscalation: false,
    readOnlyRootFilesystem: true,
    runAsNonRoot: true,
    runAsUser: 10001,
    capabilities: { drop: ['ALL'] },
    seccompProfile: { type: 'RuntimeDefault' }
};

function labels(name: string) {
    return { 'app.kubernetes.io/name': name, 'app.kubernetes.io/part-of': 'agentic-observability' };
}

function service(name: string, port: number) {
    return {
        apiVersion: 'v1', kind: 'Service',
        metadata: { name, namespace: AGENT_NAMESPACE, labels: labels(name) },
        spec: { type: 'ClusterIP', selector: { 'app.kubernetes.io/name': name }, ports: [{ name: 'http', port, targetPort: 'http' }] }
    };
}

function deployment(name: string, replicas: number, container: Record<string, unknown>, serviceAccountName?: string) {
    return {
        apiVersion: 'apps/v1', kind: 'Deployment',
        metadata: { name, namespace: AGENT_NAMESPACE, labels: labels(name) },
        spec: {
            replicas,
            selector: { matchLabels: { 'app.kubernetes.io/name': name } },
            template: {
                metadata: { labels: labels(name) },
                spec: {
                    ...(serviceAccountName ? { serviceAccountName } : {}),
                    automountServiceAccountToken: false,
                    // The image is built for linux/amd64 on the deploying machine.
                    nodeSelector: { 'kubernetes.io/arch': 'amd64' },
                    volumes: [{ name: 'tmp', emptyDir: { sizeLimit: '64Mi' } }],
                    containers: [{
                        imagePullPolicy: 'IfNotPresent',
                        securityContext: restricted,
                        volumeMounts: [{ name: 'tmp', mountPath: '/tmp' }],
                        ...container
                    }]
                }
            }
        }
    };
}

function httpProbe(port: string) {
    return { httpGet: { path: '/healthz', port }, periodSeconds: 10, timeoutSeconds: 3, failureThreshold: 3 };
}
