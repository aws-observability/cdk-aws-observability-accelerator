import * as blueprints from '@aws-quickstart/eks-blueprints';
import { HelmAddOn, HelmAddOnUserProps } from '@aws-quickstart/eks-blueprints';
import { Duration } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { LANGFUSE_NAMESPACE } from './config';

/** Chart versions verified together: Langfuse 2.4.1 (app 4.98.0) on ClickHouse operator 0.0.9. */
export const LANGFUSE_CHART_VERSION = '2.4.1';
export const CLICKHOUSE_OPERATOR_CHART_VERSION = '0.0.9';
/** Encrypted gp3 StorageClass created by the Blueprints EbsCsiDefaultStorageClassAddOn on EKS Auto Mode. */
export const AUTO_MODE_STORAGE_CLASS = 'auto-ebs-sc';
/** Kubernetes Secret (synchronized from Secrets Manager) with the project keys and admin password used at first start. */
export const LANGFUSE_INIT_SECRET = 'langfuse-init';
export const LANGFUSE_RELEASE = 'langfuse';
/** In-cluster base URL of the Langfuse web Service created by the chart. */
export const SELF_HOSTED_LANGFUSE_URL = `http://${LANGFUSE_RELEASE}-web.${LANGFUSE_NAMESPACE}.svc.cluster.local:3000`;
export const LANGFUSE_ADMIN_EMAIL = 'admin@agentic-observability.local';
export const LANGFUSE_PROJECT_ID = 'eks-agents';

/**
 * ClickHouse operator. The Langfuse 2.x chart runs ClickHouse and Keeper through its
 * `clickhouse.com/v1alpha1` resources; the operator's webhooks use cert-manager.
 */
export class ClickHouseOperatorAddOn extends HelmAddOn {
    constructor(props?: HelmAddOnUserProps) {
        super({
            name: 'clickhouse-operator',
            chart: 'clickhouse-operator-helm',
            release: 'clickhouse-operator',
            version: CLICKHOUSE_OPERATOR_CHART_VERSION,
            repository: 'oci://ghcr.io/clickhouse/clickhouse-operator-helm',
            namespace: 'clickhouse-operator-system',
            ...props
        });
    }

    @blueprints.utils.dependable(blueprints.addons.CertManagerAddOn.name)
    deploy(clusterInfo: blueprints.ClusterInfo): Promise<Construct> {
        return Promise.resolve(this.addHelmChart(clusterInfo, this.props.values ?? {}, true, true));
    }
}

function fromInitSecret(name: string, key: string) {
    return { name, valueFrom: { secretKeyRef: { name: LANGFUSE_INIT_SECRET, key } } };
}

/**
 * Helm values for a small, single-replica Langfuse for evaluation. The chart generates and
 * keeps its own database, cache, blob-store, salt and encryption credentials; the project API
 * keys and the admin password come from AWS Secrets Manager through `langfuse-init`.
 */
export function langfuseValues(storageClass: string): Record<string, unknown> {
    const small = (cpu: string, memory: string, cpuLimit: string, memoryLimit: string) =>
        ({ requests: { cpu, memory }, limits: { cpu: cpuLimit, memory: memoryLimit } });
    return {
        langfuse: {
            features: { telemetryEnabled: false, signUpDisabled: true },
            // The UI is reached with kubectl port-forward on 127.0.0.1:3000.
            nextauth: { url: 'http://localhost:3000' },
            web: { resources: small('500m', '1Gi', '2', '2Gi') },
            worker: { resources: small('250m', '512Mi', '1', '1Gi') },
            additionalEnv: [
                { name: 'LANGFUSE_INIT_ORG_ID', value: 'agentic-observability' },
                { name: 'LANGFUSE_INIT_ORG_NAME', value: 'Agentic observability' },
                { name: 'LANGFUSE_INIT_PROJECT_ID', value: LANGFUSE_PROJECT_ID },
                { name: 'LANGFUSE_INIT_PROJECT_NAME', value: 'EKS agents' },
                { name: 'LANGFUSE_INIT_USER_EMAIL', value: LANGFUSE_ADMIN_EMAIL },
                { name: 'LANGFUSE_INIT_USER_NAME', value: 'Admin' },
                fromInitSecret('LANGFUSE_INIT_PROJECT_PUBLIC_KEY', 'publicKey'),
                fromInitSecret('LANGFUSE_INIT_PROJECT_SECRET_KEY', 'secretKey'),
                fromInitSecret('LANGFUSE_INIT_USER_PASSWORD', 'adminPassword')
            ]
        },
        postgresql: { storage: { requestedSize: '10Gi', className: storageClass }, resources: small('250m', '256Mi', '1', '1Gi') },
        redis: { dataStorage: { requestedSize: '2Gi', className: storageClass }, resources: small('100m', '128Mi', '500m', '512Mi') },
        clickhouse: {
            cluster: { replicas: 1, storage: { size: '20Gi', className: storageClass }, resources: small('500m', '1Gi', '2', '3Gi') },
            keeper: { replicas: 1, storage: { size: '5Gi', className: storageClass }, resources: small('100m', '256Mi', '500m', '512Mi') }
        },
        s3: { allInOne: { data: { size: '10Gi', storageClass }, resources: small('100m', '256Mi', '1', '1Gi') } }
    };
}

export interface LangfuseAddOnProps extends HelmAddOnUserProps {
    readonly storageClass?: string;
}

/** Self-hosted Langfuse (web, worker, Postgres, Valkey, ClickHouse, SeaweedFS) in the `langfuse` namespace. */
export class LangfuseAddOn extends HelmAddOn {
    readonly options: LangfuseAddOnProps;

    constructor(props: LangfuseAddOnProps = {}) {
        super({
            name: 'langfuse',
            chart: 'langfuse',
            release: LANGFUSE_RELEASE,
            version: LANGFUSE_CHART_VERSION,
            repository: 'https://langfuse.github.io/langfuse-k8s',
            namespace: LANGFUSE_NAMESPACE,
            ...props
        });
        this.options = props;
    }

    @blueprints.utils.dependable(ClickHouseOperatorAddOn.name, 'LangfuseCredentialsAddOn')
    deploy(clusterInfo: blueprints.ClusterInfo): Promise<Construct> {
        const values = blueprints.utils.cloneDeep(langfuseValues(this.options.storageClass ?? AUTO_MODE_STORAGE_CLASS));
        // First start runs the Postgres and ClickHouse migrations, which takes several minutes.
        const chart = this.addHelmChart(clusterInfo, { ...values, ...(this.props.values ?? {}) }, false, true, Duration.minutes(15));
        return Promise.resolve(chart);
    }
}
