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
    /**
     * ADOT environment for `telemetryDestination: cloudwatch` (from `cloudWatchAgentEnv`). When set, the
     * image is built with the ADOT requirements and the agent starts under `opentelemetry-instrument`.
     */
    readonly cloudWatchEnv?: Record<string, string>;
}

/** Container command for the agent; the CloudWatch path must start under the OpenTelemetry launcher. */
export function agentCommand(props: AgentWorkloadProps): string[] | undefined {
    if (!props.cloudWatchEnv) {
        return undefined;
    }
    return ['opentelemetry-instrument', 'uvicorn', 'app:app', '--host', '0.0.0.0', '--port', String(AGENT_PORT), '--no-access-log'];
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

/** The deterministic fixture model (same image), reachable only from the gateway namespace. */
export function fixtureManifests(image: string): Record<string, unknown>[] {
    return [
        deployment(FIXTURE_NAME, 1, {
            name: FIXTURE_NAME,
            image,
            command: ['uvicorn', 'fixture_model:app', '--host', '0.0.0.0', '--port', String(FIXTURE_PORT), '--no-access-log'],
            ports: [{ name: 'http', containerPort: FIXTURE_PORT }],
            resources: { requests: { cpu: '50m', memory: '96Mi' }, limits: { cpu: '250m', memory: '192Mi' } },
            readinessProbe: httpProbe('http'),
            livenessProbe: httpProbe('http')
        }),
        service(FIXTURE_NAME, FIXTURE_PORT),
        networkPolicy(`${FIXTURE_NAME}-from-gateway`, AGENT_NAMESPACE, FIXTURE_NAME, GATEWAY_NAMESPACE, FIXTURE_PORT)
    ];
}

/** Allow ingress to `podName` pods only from pods in `fromNamespace`, on one port. */
export function networkPolicy(name: string, namespace: string, podName: string, fromNamespace: string, port: number) {
    return {
        apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy',
        metadata: { name, namespace },
        spec: {
            podSelector: { matchLabels: { 'app.kubernetes.io/name': podName } },
            policyTypes: ['Ingress'],
            ingress: [{
                from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': fromNamespace } } }],
                ports: [{ protocol: 'TCP', port }]
            }]
        }
    };
}

/**
 * EKS Auto Mode enforces NetworkPolicies only after its network policy controller is enabled
 * through this ConfigMap. Pods without a policy keep the default allow behavior.
 */
export function networkPolicyControllerConfig() {
    return {
        apiVersion: 'v1', kind: 'ConfigMap',
        metadata: { name: 'amazon-vpc-cni', namespace: 'kube-system' },
        data: { 'enable-network-policy-controller': 'true' }
    };
}

/** Agent environment. Credentials come from a Secret reference, never from literal values. */
export function agentEnv(props: AgentWorkloadProps): Record<string, unknown>[] {
    const { options } = props;
    const destination = props.cloudWatchEnv ? 'cloudwatch' : props.langfuseBaseUrl ? options.telemetryDestination : 'none';
    const env: Record<string, unknown>[] = [
        { name: 'AGENT_NAME', value: AGENT_NAME },
        { name: 'MODEL_MODE', value: options.modelMode },
        { name: 'MODEL_ID', value: gatewayModelId(options) },
        { name: 'MODEL_MAX_TOKENS', value: String(options.bedrock.maxTokens) },
        { name: 'MODEL_GATEWAY_URL', value: GATEWAY_URL },
        { name: 'TELEMETRY_DESTINATION', value: destination },
        { name: 'CAPTURE_CONTENT', value: String(options.captureContent) },
        { name: 'OTEL_SERVICE_NAME', value: AGENT_NAME },
        { name: 'DEPLOYMENT_ENVIRONMENT', value: options.environment },
        { name: 'POD_NAME', valueFrom: { fieldRef: { fieldPath: 'metadata.name' } } }
    ];
    if (destination === 'langfuse') {
        env.push(
            { name: 'LANGFUSE_BASE_URL', value: props.langfuseBaseUrl },
            { name: 'LANGFUSE_PUBLIC_KEY', valueFrom: { secretKeyRef: { name: AGENT_LANGFUSE_SECRET, key: 'LANGFUSE_PUBLIC_KEY' } } },
            { name: 'LANGFUSE_SECRET_KEY', valueFrom: { secretKeyRef: { name: AGENT_LANGFUSE_SECRET, key: 'LANGFUSE_SECRET_KEY' } } }
        );
    }
    if (props.cloudWatchEnv) {
        // Appended after POD_NAME so Kubernetes can expand $(POD_NAME) in OTEL_RESOURCE_ATTRIBUTES.
        for (const [name, value] of Object.entries(props.cloudWatchEnv)) {
            const existing = env.findIndex(item => item.name === name);
            if (existing >= 0) {
                env.splice(existing, 1);
            }
            env.push({ name, value });
        }
    }
    return env;
}

/** Agent ServiceAccount, Deployment and ClusterIP Service, plus the gateway's ingress policy. */
export function agentManifests(props: AgentWorkloadProps, image: string): Record<string, unknown>[] {
    return [
        {
            apiVersion: 'v1', kind: 'ServiceAccount',
            metadata: { name: AGENT_NAME, namespace: AGENT_NAMESPACE, labels: labels(AGENT_NAME) },
            automountServiceAccountToken: false
        },
        deployment(AGENT_NAME, props.options.agentReplicas, {
            name: 'agent',
            image,
            ...(agentCommand(props) ? { command: agentCommand(props) } : {}),
            ports: [{ name: 'http', containerPort: AGENT_PORT }],
            env: agentEnv(props),
            resources: { requests: { cpu: '100m', memory: '256Mi' }, limits: { cpu: '500m', memory: '512Mi' } },
            readinessProbe: httpProbe('http'),
            livenessProbe: { ...httpProbe('http'), initialDelaySeconds: 10 }
        }, AGENT_NAME),
        service(AGENT_NAME, AGENT_PORT),
        networkPolicy('bifrost-from-agents', GATEWAY_NAMESPACE, 'bifrost', AGENT_NAMESPACE, 8080)
    ];
}

const OPTIONAL_PREREQUISITES = ['LangfuseCredentialsAddOn', 'BifrostAddOn', 'CloudWatchDestinationAddOn'];

/**
 * The sample agent layer: the agent image (built from `agent/` as a CDK Docker image asset),
 * the agent and, in fixture mode, the fixture model. The telemetry destination is selected
 * only through environment variables, so other patterns can reuse this add-on as is.
 */
export class AgentWorkloadAddOn implements blueprints.ClusterAddOn {
    id?: string;

    constructor(readonly props: AgentWorkloadProps) {}

    deploy(clusterInfo: blueprints.ClusterInfo): Promise<Construct> {
        const cluster = clusterInfo.cluster;
        const stack = Stack.of(cluster);
        const image = new ecrAssets.DockerImageAsset(stack, 'SampleAgentImage', {
            directory: AGENT_SOURCE_DIR,
            platform: ecrAssets.Platform.LINUX_AMD64,
            ...(this.props.cloudWatchEnv ? { buildArgs: { REQUIREMENTS: 'requirements-cloudwatch.txt' } } : {})
        });
        const manifests = agentManifests(this.props, image.imageUri);
        if (clusterInfo.getScheduledAddOn('LangfuseCredentialsAddOn') === undefined) {
            // Without the credentials add-on nothing else creates the agent namespace.
            manifests.unshift({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: AGENT_NAMESPACE, labels: labels(AGENT_NAMESPACE) } });
        }
        if (this.props.options.modelMode === 'fixture') {
            manifests.push(...fixtureManifests(image.imageUri));
        }
        const workload = new eks.KubernetesManifest(stack, 'SampleAgentWorkload', { cluster, manifest: manifests, overwrite: true });
        workload.node.addDependency(image);
        const policyController = new eks.KubernetesManifest(stack, 'NetworkPolicyController', {
            cluster, manifest: [networkPolicyControllerConfig()], overwrite: true
        });
        workload.node.addDependency(policyController);
        // Wait for the Secrets and the gateway when this pattern provides them; a pattern that
        // swaps the destination can reuse the add-on without either.
        const prerequisites = OPTIONAL_PREREQUISITES.map(name => clusterInfo.getScheduledAddOn(name)).filter(p => p !== undefined);
        return Promise.all(prerequisites).then(constructs => {
            constructs.forEach(construct => workload.node.addDependency(construct));
            return workload;
        });
    }
}
