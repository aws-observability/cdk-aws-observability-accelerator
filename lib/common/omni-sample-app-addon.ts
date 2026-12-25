import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as blueprints from '@aws-quickstart/eks-blueprints';
import { Token } from 'aws-cdk-lib';
import { Construct } from 'constructs';

/**
 * Opt-in onboarding of a two-service sample into an existing Amazon CloudWatch Omni space.
 *
 * The space owner creates the Omni domain, space, Dataset integration, Transaction Search
 * (OTel span ingestion) and IAM Identity Center sign-in. This module never touches them.
 * It only configures what the cluster operator owns: the CloudWatch Observability add-on
 * OTLP endpoint and the sample workloads that send OTLP to it.
 */
export const OMNI_CONTEXT_KEY = 'omniOnboarding';

/** Regions listed in "Supported Regions for CloudWatch Omni" (December 2026). */
export const OMNI_REGIONS: readonly string[] = [
    'us-east-1', 'us-east-2', 'us-west-2', 'ca-central-1', 'sa-east-1', 'ap-south-1',
    'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'eu-central-1', 'eu-west-1', 'eu-west-2'
];

/** The OTLP endpoint is on by default from version 8.0.0 of the add-on. */
export const MIN_ADDON_MAJOR = 8;

/** EKS default build for Kubernetes 1.35 in us-east-1 on 2026-12-25 (aws eks describe-addon-versions). */
export const DEFAULT_ADDON_VERSION = 'v8.0.1-eksbuild.1';

export const SAMPLE_IMAGES = {
    python: 'public.ecr.aws/docker/library/python:3.15.3-slim',
    otelPython: 'ghcr.io/open-telemetry/opentelemetry-operator/autoinstrumentation-python:0.67b1'
};

export const FRONTEND = 'omni-frontend';
export const BACKEND = 'omni-backend';
export const TRAFFIC = 'omni-traffic';
const PORT = 8080;
const AGENT_OTLP_HTTP = 'http://cloudwatch-agent.amazon-cloudwatch.svc.cluster.local:4318';
const OTEL_DIR = '/otel-auto-instrumentation-python';

export interface OmniOnboardingOptions {
    /** Namespace that holds the sample; also used as `service.namespace`. */
    readonly namespace: string;
    /** Value of `deployment.environment.name` on every signal the sample sends. */
    readonly environmentName: string;
    /** amazon-cloudwatch-observability add-on version, 8.0.0 or later (default DEFAULT_ADDON_VERSION). */
    readonly cloudWatchAddOnVersion: string;
    /** Deploy the sample workloads. Set false to remove them and keep the add-on settings. */
    readonly sampleApp: boolean;
    /** Account that hosts the Omni space. Must match the deployment account when set. */
    readonly spaceAccount?: string;
    /** Region that hosts the Omni space. Must match the deployment Region when set. */
    readonly spaceRegion?: string;
}

function invalid(message: string): never {
    throw new Error(`${OMNI_CONTEXT_KEY}: ${message}`);
}

/**
 * Reads the `omniOnboarding` context object (or its JSON string from `-c`).
 * Returns undefined unless `enabled` is true, so the ordinary native pattern is unchanged.
 */
export function omniOnboardingOptions(scope: Construct): OmniOnboardingOptions | undefined {
    let raw = scope.node.tryGetContext(OMNI_CONTEXT_KEY);
    if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch { invalid('pass a JSON object, for example {"enabled":true}'); }
    }
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== 'object' || Array.isArray(raw)) invalid('must be an object');
    if (raw.enabled !== true && raw.enabled !== 'true') return undefined;

    const namespace = raw.namespace ?? 'omni-sample';
    if (typeof namespace !== 'string' || !/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(namespace)) {
        invalid('namespace must be a Kubernetes namespace name');
    }
    if (['default', 'kube-system', 'amazon-cloudwatch'].includes(namespace)) {
        invalid(`use a dedicated namespace, not ${namespace}, so teardown removes only the sample`);
    }
    const environmentName = raw.environmentName ?? 'omni-sample';
    if (typeof environmentName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:/._-]{0,127}$/.test(environmentName)) {
        invalid('environmentName must be 1-128 letters, digits or : / . _ -');
    }
    const version = raw.cloudWatchAddOnVersion ?? DEFAULT_ADDON_VERSION;
    const major = typeof version === 'string' ? /^v(\d+)\.\d+\.\d+-eksbuild\.\d+$/.exec(version) : null;
    if (!major || Number(major[1]) < MIN_ADDON_MAJOR) {
        invalid(`cloudWatchAddOnVersion must name an amazon-cloudwatch-observability build v${MIN_ADDON_MAJOR}.0.0 ` +
            'or later, for example the output of aws eks describe-addon-versions');
    }
    const sampleApp = raw.sampleApp === undefined ? true : raw.sampleApp === true || raw.sampleApp === 'true';
    for (const key of ['spaceAccount', 'spaceRegion'] as const) {
        if (raw[key] !== undefined && typeof raw[key] !== 'string') invalid(`${key} must be a string`);
    }
    return { namespace, environmentName, cloudWatchAddOnVersion: version, sampleApp,
        spaceAccount: raw.spaceAccount, spaceRegion: raw.spaceRegion };
}

/** A space reads telemetry from its own account and Region only. */
export function checkSpaceTarget(options: OmniOnboardingOptions, account: string, region: string) {
    if (options.spaceAccount && account && !Token.isUnresolved(account) && options.spaceAccount !== account) {
        invalid(`the space is in account ${options.spaceAccount} but the stack deploys to ${account}`);
    }
    if (options.spaceRegion && region && !Token.isUnresolved(region) && options.spaceRegion !== region) {
        invalid(`the space is in ${options.spaceRegion} but the stack deploys to ${region}`);
    }
    if (region && !Token.isUnresolved(region) && !OMNI_REGIONS.includes(region)) {
        blueprints.utils.userLog.warn(`CloudWatch Omni is not listed as available in ${region}; ` +
            'the sample still sends telemetry to CloudWatch, but no space can read it there.');
    }
}

/** Languages that Application Signals Auto monitor instruments (add-on configuration reference). */
export const AUTO_MONITOR_LANGUAGES = ['java', 'python', 'nodejs', 'dotnet'] as const;

/**
 * Add-on configuration for the operator side: keep the OTLP endpoint on and keep
 * Application Signals Auto monitor away from the sample so its SDK is the only instrumentation.
 */
export function cloudWatchInsightsProps(options: OmniOnboardingOptions): blueprints.addons.CloudWatchInsightsAddOnProps {
    return {
        version: options.cloudWatchAddOnVersion,
        customCloudWatchAgentConfig: {
            otlp: { enabled: true },
            // Auto monitor annotates every Service workload for each language it supports; exclude all of them.
            manager: { applicationSignals: { autoMonitor: { exclude: Object.fromEntries(
                AUTO_MONITOR_LANGUAGES.map(language => [language, { namespaces: [options.namespace] }])) } } }
        }
    };
}

const labels = (name: string) => ({
    'app.kubernetes.io/name': name,
    'app.kubernetes.io/part-of': 'omni-sample',
    'app.kubernetes.io/managed-by': 'cdk-aws-observability-accelerator'
});

const restricted = {
    allowPrivilegeEscalation: false,
    readOnlyRootFilesystem: true,
    capabilities: { drop: ['ALL'] }
};

const podSecurity = {
    runAsNonRoot: true,
    runAsUser: 65534,
    runAsGroup: 65534,
    seccompProfile: { type: 'RuntimeDefault' }
};

function otelEnv(options: OmniOnboardingOptions, service: string) {
    const fieldRef = (name: string, fieldPath: string) => ({ name, valueFrom: { fieldRef: { fieldPath } } });
    return [
        fieldRef('POD_NAME', 'metadata.name'),
        fieldRef('POD_UID', 'metadata.uid'),
        fieldRef('POD_NAMESPACE', 'metadata.namespace'),
        { name: 'OTEL_SERVICE_NAME', value: service },
        { name: 'OTEL_RESOURCE_ATTRIBUTES', value: `service.namespace=${options.namespace},` +
            `deployment.environment.name=${options.environmentName},` +
            'k8s.namespace.name=$(POD_NAMESPACE),k8s.pod.name=$(POD_NAME),k8s.pod.uid=$(POD_UID)' },
        { name: 'OTEL_EXPORTER_OTLP_ENDPOINT', value: AGENT_OTLP_HTTP },
        { name: 'OTEL_EXPORTER_OTLP_PROTOCOL', value: 'http/protobuf' },
        { name: 'OTEL_TRACES_EXPORTER', value: 'otlp' },
        { name: 'OTEL_METRICS_EXPORTER', value: 'otlp' },
        { name: 'OTEL_LOGS_EXPORTER', value: 'otlp' },
        // With distro 0.67b1 the bundled logging instrumentation exports standard library logs. The older
        // OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED switch is deprecated and, when set, exported no records.
        { name: 'OTEL_PYTHON_DISABLED_INSTRUMENTATIONS', value: 'system_metrics' },
        { name: 'OTEL_METRIC_EXPORT_INTERVAL', value: '30000' },
        { name: 'OTEL_PROPAGATORS', value: 'tracecontext,baggage' },
        { name: 'OTEL_SEMCONV_STABILITY_OPT_IN', value: 'http' },
        { name: 'PYTHONPATH', value: `${OTEL_DIR}/opentelemetry/instrumentation/auto_instrumentation:${OTEL_DIR}` },
        { name: 'PYTHONDONTWRITEBYTECODE', value: '1' },
        { name: 'PYTHONUNBUFFERED', value: '1' }
    ];
}

function serviceWorkload(options: OmniOnboardingOptions, name: string, role: string, env: object[] = []) {
    const deployment = {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        metadata: { name, namespace: options.namespace, labels: labels(name) },
        spec: {
            replicas: 1,
            selector: { matchLabels: { 'app.kubernetes.io/name': name } },
            template: {
                metadata: {
                    labels: labels(name),
                    annotations: { 'resource.opentelemetry.io/service.name': name }
                },
                spec: {
                    serviceAccountName: 'omni-sample',
                    automountServiceAccountToken: false,
                    securityContext: podSecurity,
                    initContainers: [{
                        name: 'otel-python',
                        image: SAMPLE_IMAGES.otelPython,
                        command: ['cp', '-r', '/autoinstrumentation/.', OTEL_DIR],
                        volumeMounts: [{ name: 'otel', mountPath: OTEL_DIR }],
                        resources: { requests: { cpu: '10m', memory: '32Mi' }, limits: { cpu: '200m', memory: '64Mi' } },
                        securityContext: restricted
                    }],
                    containers: [{
                        name: 'app',
                        image: SAMPLE_IMAGES.python,
                        command: ['python', '/app/app.py', role],
                        env: [...otelEnv(options, name), { name: 'PORT', value: String(PORT) }, ...env],
                        ports: [{ name: 'http', containerPort: PORT }],
                        readinessProbe: { tcpSocket: { port: 'http' }, periodSeconds: 10 },
                        livenessProbe: { tcpSocket: { port: 'http' }, initialDelaySeconds: 15, periodSeconds: 20 },
                        resources: { requests: { cpu: '50m', memory: '96Mi' }, limits: { cpu: '250m', memory: '192Mi' } },
                        securityContext: restricted,
                        volumeMounts: [
                            { name: 'code', mountPath: '/app', readOnly: true },
                            { name: 'otel', mountPath: OTEL_DIR, readOnly: true }
                        ]
                    }],
                    volumes: [
                        { name: 'code', configMap: { name: 'omni-sample-code' } },
                        { name: 'otel', emptyDir: { sizeLimit: '256Mi' } }
                    ]
                }
            }
        }
    };
    const service = {
        apiVersion: 'v1',
        kind: 'Service',
        metadata: { name, namespace: options.namespace, labels: labels(name) },
        spec: {
            selector: { 'app.kubernetes.io/name': name },
            ports: [{ name: 'http', port: PORT, targetPort: 'http' }]
        }
    };
    return [deployment, service];
}

function trafficGenerator(options: OmniOnboardingOptions) {
    return {
        apiVersion: 'batch/v1',
        kind: 'CronJob',
        metadata: { name: TRAFFIC, namespace: options.namespace, labels: labels(TRAFFIC) },
        spec: {
            // One 60-request burst (about five minutes) every ten minutes keeps telemetry fresh at a bounded rate.
            schedule: '*/10 * * * *',
            concurrencyPolicy: 'Forbid',
            startingDeadlineSeconds: 300,
            successfulJobsHistoryLimit: 1,
            failedJobsHistoryLimit: 1,
            jobTemplate: {
                spec: {
                    backoffLimit: 0,
                    activeDeadlineSeconds: 420,
                    template: {
                        metadata: { labels: labels(TRAFFIC) },
                        spec: {
                            restartPolicy: 'Never',
                            serviceAccountName: 'omni-sample',
                            automountServiceAccountToken: false,
                            securityContext: podSecurity,
                            containers: [{
                                name: 'traffic',
                                image: SAMPLE_IMAGES.python,
                                command: ['python', '/app/traffic.py'],
                                env: [
                                    { name: 'TARGET_URL', value: `http://${FRONTEND}.${options.namespace}.svc.cluster.local:${PORT}/` },
                                    { name: 'REQUESTS', value: '60' },
                                    { name: 'INTERVAL_SECONDS', value: '5' },
                                    { name: 'PYTHONDONTWRITEBYTECODE', value: '1' }
                                ],
                                resources: { requests: { cpu: '10m', memory: '32Mi' }, limits: { cpu: '100m', memory: '64Mi' } },
                                securityContext: restricted,
                                volumeMounts: [{ name: 'code', mountPath: '/app', readOnly: true }]
                            }],
                            volumes: [{ name: 'code', configMap: { name: 'omni-sample-code' } }]
                        }
                    }
                }
            }
        }
    };
}

/** Every Kubernetes object of the sample, in apply order, without the namespace. */
export function omniSampleManifests(options: OmniOnboardingOptions): Record<string, any>[] {
    const source = (file: string) => readFileSync(join(__dirname, 'resources', 'omni-sample', file), 'utf8');
    return [
        {
            apiVersion: 'v1',
            kind: 'ServiceAccount',
            metadata: { name: 'omni-sample', namespace: options.namespace, labels: labels('omni-sample') },
            automountServiceAccountToken: false
        },
        {
            apiVersion: 'v1',
            kind: 'ConfigMap',
            metadata: { name: 'omni-sample-code', namespace: options.namespace, labels: labels('omni-sample') },
            data: { 'app.py': source('app.py'), 'traffic.py': source('traffic.py') }
        },
        ...serviceWorkload(options, BACKEND, 'backend'),
        ...serviceWorkload(options, FRONTEND, 'frontend', [
            { name: 'BACKEND_URL', value: `http://${BACKEND}.${options.namespace}.svc.cluster.local:${PORT}/api/item` }
        ]),
        trafficGenerator(options)
    ];
}

/**
 * Deploys the sample namespace and workloads after the CloudWatch Observability add-on,
 * whose agent DaemonSet serves the OTLP endpoint the sample exports to.
 */
export class OmniSampleAppAddOn implements blueprints.ClusterAddOn {
    constructor(readonly options: OmniOnboardingOptions) {}

    @blueprints.utils.dependable(blueprints.addons.CloudWatchInsights.name)
    deploy(clusterInfo: blueprints.ClusterInfo): Promise<Construct> {
        const cluster = clusterInfo.cluster;
        const namespace = blueprints.utils.createNamespace(this.options.namespace, cluster, true, true,
            undefined, labels('omni-sample'));
        const manifest = cluster.addManifest('omni-sample-app', ...omniSampleManifests(this.options));
        manifest.node.addDependency(namespace);
        return Promise.resolve(manifest);
    }
}

/**
 * Applies the opt-in to an ObservabilityBuilder before enableNativePatternAddOns() and returns
 * the extra add-ons to pass to addOns(). Returns an empty list when onboarding is off.
 * Pass the props already given to the builder (for example the Container Insights mode) as `base`
 * so their agent configuration is kept: the builder replaces customCloudWatchAgentConfig as a whole.
 */
export function omniOnboardingAddOns(scope: Construct, builder: blueprints.ObservabilityBuilder,
    account: string, region: string, base: blueprints.addons.CloudWatchInsightsAddOnProps = {}): blueprints.ClusterAddOn[] {
    const options = omniOnboardingOptions(scope);
    if (!options) return [];
    checkSpaceTarget(options, account, region);
    const omni = cloudWatchInsightsProps(options);
    builder.withCloudWatchInsightsProps({ ...omni, customCloudWatchAgentConfig: {
        ...base.customCloudWatchAgentConfig, ...omni.customCloudWatchAgentConfig } });
    return options.sampleApp ? [new OmniSampleAppAddOn(options)] : [];
}
