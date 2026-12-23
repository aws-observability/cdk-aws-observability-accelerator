import { AmpAddOnProps, utils } from '@aws-quickstart/eks-blueprints';
import { Stage } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { writeFileSync } from 'fs';
import { join } from 'path';

interface CollectorOptions {
    logGroupName?: string;
    logStreamName?: string;
    region?: string;
    kubecostDomain?: string;
}

export function ampCollector(scope: Construct, stackId: string, options: CollectorOptions = {}): AmpAddOnProps['openTelemetryCollector'] {
    const cost = options.kubecostDomain !== undefined;
    const enabled = (pattern: string) => !cost && utils.booleanFromContext(scope, pattern + '.pattern.enabled', false);
    const metrics = enabled('adotcollectormetrics');
    const logs = options.logGroupName !== undefined && (cost || enabled('adotcontainerlogs'));
    const java = enabled('java');
    const nginx = enabled('nginx');
    const istio = enabled('istio');
    if (!(cost || metrics || logs || java || nginx || istio)) return undefined;

    const sections = {
        kubecostJob: cost,
        enableJavaMonJob: java,
        enableNginxMonJob: nginx,
        enableIstioMonJob: istio,
        enableAPIserverJob: enabled('apiserver'),
        enableAdotMetricsCollectionJob: metrics,
        enableAdotMetricsCollectionTelemetry: cost || metrics,
        enableAdotContainerLogsReceiver: logs,
        enableAdotContainerLogsExporter: logs,
        enableAdotContainerLogsPipeline: logs
    };
    let manifest = utils.readYamlDocument(join(__dirname, 'resources', 'otel-collector-config.yml'));
    for (const [section, include] of Object.entries(sections)) {
        manifest = utils.changeTextBetweenTokens(manifest, '{{ start ' + section + ' }}', '{{ stop ' + section + ' }}', include);
    }
    // Blueprints reads the selected file asynchronously. Each stack owns its copy in the cloud assembly.
    const stage = Stage.isStage(scope) ? scope : Stage.of(scope)!;
    const manifestPath = join(stage.outdir, encodeURIComponent(stackId) + '-amp-collector.yaml');
    writeFileSync(manifestPath, manifest);
    return {
        manifestPath,
        manifestParameterMap: {
            ...(java && { javaScrapeSampleLimit: 1000, javaPrometheusMetricsEndpoint: '/metrics' }),
            ...(nginx && { nginxScrapeSampleLimit: 1000, nginxPrometheusMetricsEndpoint: '/metrics' }),
            ...(logs && { logGroupName: options.logGroupName, logStreamName: options.logStreamName, logRetentionDays: 30, awsRegion: options.region }),
            ...(cost && { subdomain: options.kubecostDomain })
        }
    };
}
