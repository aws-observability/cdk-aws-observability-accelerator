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
