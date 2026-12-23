import { utils } from '@aws-quickstart/eks-blueprints';
import { StackProps } from 'aws-cdk-lib';
import { KubernetesManifest, KubernetesManifestProps } from 'aws-cdk-lib/aws-eks';

// Blueprints 1.19 templates interpolate cluster and AMP values into a YAML string.
// Convert after interpolation, before CDK serializes the manifest for kubectl.
export const collectorStackProps: StackProps = {
    propertyInjectors: [{
        constructUniqueId: KubernetesManifest.PROPERTY_INJECTION_ID,
        inject(props: KubernetesManifestProps): KubernetesManifestProps {
            const manifest = props.manifest.map(resource => {
                if (resource.kind !== 'OpenTelemetryCollector' || resource.apiVersion !== 'opentelemetry.io/v1alpha1') {
                    return resource;
                }
                const config = utils.loadYaml(resource.spec.config);
                // Some upstream templates leave unused top-level sections (such as processors) empty.
                for (const key of Object.keys(config)) {
                    if (config[key] === null) delete config[key];
                }
                return {
                    ...resource,
                    apiVersion: 'opentelemetry.io/v1beta1',
                    spec: { ...resource.spec, config }
                };
            });
            return { ...props, manifest };
        }
    }]
};
