import { addons, DEFAULT_VERSION } from '@aws-quickstart/eks-blueprints';
import { KubernetesVersion } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';

export function kubernetesVersion(scope: Construct): KubernetesVersion {
    const version = scope.node.tryGetContext('eks.version');
    if (version === undefined) return DEFAULT_VERSION;
    if (typeof version !== 'string' || !/^1\.\d+$/.test(version)) {
        throw new Error('Set eks.version to a Kubernetes minor version string, for example "1.33".');
    }
    return KubernetesVersion.of(version);
}

// The autoscaler image must match the control-plane minor during each upgrade step.
const autoscalerCharts: Record<string, string> = {
    '1.29': '9.36.0',
    '1.30': '9.37.0',
    '1.31': '9.44.0',
    '1.32': '9.46.6',
    '1.33': '9.51.0',
    '1.34': '9.53.0',
    '1.35': '9.59.0'
};

export function clusterAutoscaler(scope: Construct) {
    return new addons.ClusterAutoScalerAddOn({ version: autoscalerCharts[kubernetesVersion(scope).version] ?? 'auto' });
}

export const gpuOperatorChartVersion = 'v26.3.3';
const istioChart = { version: '1.32.2', repository: 'https://blob.istio.io/istio-release/charts' };

export function istioAddOns() {
    return [
        new addons.IstioBaseAddOn(istioChart),
        new addons.IstioControlPlaneAddOn(istioChart),
        new addons.IstioIngressGatewayAddon(istioChart),
        new addons.IstioCniAddon(istioChart)
    ];
}
