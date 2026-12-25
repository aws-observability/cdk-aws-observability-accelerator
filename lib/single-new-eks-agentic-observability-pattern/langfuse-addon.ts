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
