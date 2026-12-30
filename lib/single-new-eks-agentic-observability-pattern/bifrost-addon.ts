import * as blueprints from '@aws-quickstart/eks-blueprints';
import { HelmAddOn, HelmAddOnUserProps } from '@aws-quickstart/eks-blueprints';
import { Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { BedrockOptions, bedrockResourceArns, GATEWAY_NAMESPACE, ModelMode } from './config';

/** Bifrost chart and image versions verified together in the local and live tests. */
export const BIFROST_CHART_VERSION = '2.1.54';
export const BIFROST_IMAGE_TAG = 'v2.9.2';
export const BIFROST_SERVICE_ACCOUNT = 'bifrost';
/** Kubernetes Secret (synchronized from Secrets Manager) holding the Langfuse OTLP `authorization` header value. */
export const GATEWAY_OTLP_SECRET = 'langfuse-otlp';
/** Model ID the fixture model answers to behind Bifrost's OpenAI-compatible provider. */
export const FIXTURE_MODEL_ID = 'fixture-model';

export interface BifrostAddOnProps extends HelmAddOnUserProps {
    readonly modelMode: ModelMode;
    readonly bedrock: BedrockOptions;
    /** In-cluster URL of the fixture model, used when `modelMode` is `fixture`. */
    readonly fixtureBaseUrl: string;
    /** Full Langfuse OTLP traces URL. Leave undefined to disable Bifrost's span export. */
    readonly otlpTracesUrl?: string;
    readonly captureContent: boolean;
}

const defaultProps = {
    name: 'bifrost',
    chart: 'bifrost',
    release: 'bifrost',
    version: BIFROST_CHART_VERSION,
    repository: 'https://maximhq.github.io/bifrost/helm-charts',
    namespace: GATEWAY_NAMESPACE
};

/** The one provider Bifrost routes to: the fixture model or a single Bedrock model. */
export function bifrostProviders(props: BifrostAddOnProps, region: string): Record<string, unknown> {
    if (props.modelMode === 'fixture') {
        return {
            openai: {
                // Not a credential: the fixture model ignores it, but the provider requires a key entry.
                keys: [{ name: 'fixture', value: 'fixture-no-auth', weight: 1, models: [FIXTURE_MODEL_ID] }],
                network_config: { base_url: props.fixtureBaseUrl, allow_private_network: true, max_retries: 0 }
            }
        };
    }
    return {
        bedrock: {
            // No static keys: the AWS SDK default chain resolves the Pod Identity credentials.
            keys: [{ name: 'pod-identity', value: '', weight: 1, models: [props.bedrock.modelId], bedrock_key_config: { region } }],
            network_config: { max_retries: 1, default_request_timeout_in_seconds: 60 }
        }
    };
}

/** Bifrost's OpenTelemetry plugin: OTLP/HTTP straight to Langfuse with Basic auth from a Kubernetes Secret. */
export function bifrostOtelPlugin(props: BifrostAddOnProps): Record<string, unknown> {
    if (!props.otlpTracesUrl) {
        return { enabled: false };
    }
    return {
        enabled: true,
        config: {
            service_name: 'bifrost',
            // Bifrost posts to this URL as is, so it must include /v1/traces.
            collector_url: props.otlpTracesUrl,
            trace_type: 'genai_extension',
            protocol: 'http',
            // Plain HTTP only for the in-cluster Langfuse service; external Langfuse uses TLS.
            insecure: props.otlpTracesUrl.startsWith('http://'),
            headers: {
                Authorization: 'env.LANGFUSE_OTLP_AUTHORIZATION',
                'x-langfuse-ingestion-version': '4'
            },
            disable_content_logging: !props.captureContent,
            // Keep the HTTP and model-call spans; drop one span per internal plugin hook.
            plugin_span_filter: { mode: 'include', plugins: [] }
        }
    };
}

/** Helm values for the Bifrost chart. Exported so tests and the local kind run use the same values. */
export function bifrostValues(props: BifrostAddOnProps, region: string): Record<string, unknown> {
    const env: Record<string, unknown>[] = [{ name: 'AWS_REGION', value: region }];
    if (props.otlpTracesUrl) {
        env.push({ name: 'LANGFUSE_OTLP_AUTHORIZATION', valueFrom: { secretKeyRef: { name: GATEWAY_OTLP_SECRET, key: 'authorization' } } });
    }
    return {
        image: { tag: BIFROST_IMAGE_TAG },
        serviceAccount: { create: true, name: BIFROST_SERVICE_ACCOUNT },
        // No cluster-wide RBAC: the license check and peer discovery are Enterprise and cluster-mode features.
        rbac: { podDiscovery: { enabled: false }, licenseCheck: { create: false } },
        resources: { requests: { cpu: '250m', memory: '256Mi' }, limits: { cpu: '1', memory: '512Mi' } },
        env,
        bifrost: {
            logLevel: 'info',
            client: {
                // Inference stays reachable only inside the cluster (ClusterIP Service and a NetworkPolicy).
                enforceAuthOnInference: false,
                enableLogging: false,
                disableContentLogging: !props.captureContent
            },
            providers: bifrostProviders(props, region),
            plugins: { otel: bifrostOtelPlugin(props) }
        },
        // Configuration comes from the chart's config.json; nothing needs to survive a pod restart.
        storage: { mode: 'sqlite', persistence: { enabled: false }, logsStore: { enabled: false } }
    };
}

/** Bedrock permissions for Bifrost: invoke the configured model or inference profile, nothing else. */
export function bifrostBedrockPolicy(modelId: string, stack: Stack): iam.PolicyDocument {
    return new iam.PolicyDocument({
        statements: [new iam.PolicyStatement({
            sid: 'InvokeConfiguredModelOnly',
            actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
            resources: bedrockResourceArns(modelId, stack.partition, stack.region, stack.account)
        })]
    });
}

/**
 * Bifrost LLM gateway. In `bifrost` model mode it is the only workload with Bedrock access,
 * through an EKS Pod Identity association scoped to the configured model.
 */
export class BifrostAddOn extends HelmAddOn {
    readonly options: BifrostAddOnProps;

    constructor(props: BifrostAddOnProps) {
        super({ ...defaultProps, ...props });
        this.options = { ...defaultProps, ...props };
    }

    deploy(clusterInfo: blueprints.ClusterInfo): Promise<Construct> {
        const cluster = clusterInfo.cluster;
        const stack = Stack.of(cluster);
        // The credentials add-on creates the namespace and the OTLP Secret when present.
        const credentials = clusterInfo.getScheduledAddOn('LangfuseCredentialsAddOn');
        const values = blueprints.utils.cloneDeep(bifrostValues(this.options, stack.region));
        const chart = this.addHelmChart(clusterInfo, { ...values, ...(this.options.values ?? {}) }, credentials === undefined, true);
        if (this.options.modelMode === 'bifrost') {
            const association = blueprints.utils.podIdentityAssociation(cluster, BIFROST_SERVICE_ACCOUNT, this.props.namespace!,
                bifrostBedrockPolicy(this.options.bedrock.modelId, stack));
            chart.node.addDependency(association);
        }
        if (credentials === undefined) {
            return Promise.resolve(chart);
        }
        return credentials.then(construct => {
            chart.node.addDependency(construct);
            return chart;
        });
    }
}
