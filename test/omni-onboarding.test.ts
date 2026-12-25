import { readFileSync } from 'node:fs';
import { EksBlueprint, HelmAddOn } from '@aws-quickstart/eks-blueprints';
import { CoreAddOn } from '@aws-quickstart/eks-blueprints/dist/addons/core-addon';
import * as importedCluster from '@aws-quickstart/eks-blueprints/dist/cluster-providers/import-cluster-provider';
import * as yaml from '@aws-quickstart/eks-blueprints/dist/utils/yaml-utils';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Vpc } from 'aws-cdk-lib/aws-ec2';
import ExistingNativePattern from '../lib/existing-eks-awsnative-observability-pattern';
import NativePattern from '../lib/single-new-eks-awsnative-observability-pattern';
import { BACKEND, DEFAULT_ADDON_VERSION, FRONTEND, TRAFFIC } from '../lib/common/omni-sample-app-addon';

const ADDON_VERSION = 'v8.0.0-eksbuild.1';
const enabled = { enabled: true, cloudWatchAddOnVersion: ADDON_VERSION };

beforeAll(() => {
    HelmAddOn.validateHelmVersions = false;
    jest.spyOn(CoreAddOn.prototype, 'provideVersion').mockImplementation(async function (this: CoreAddOn, version) {
        return this.provideDefaultAutoVersion(version);
    });
    jest.spyOn(yaml, 'loadExternalYaml').mockReturnValue([
        { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'vendor-manifest-fixture' } }
    ]);
});

afterAll(() => jest.restoreAllMocks());

async function synthesizeNative(overrides: Record<string, unknown> = {}): Promise<Template> {
    const context = { ...JSON.parse(readFileSync('cdk.json', 'utf8')).context, ...overrides };
    const app = new App({ context, autoSynth: false });
    new NativePattern(app, 'test');
    const stack = app.node.findChild('test-observability-accelerator') as EksBlueprint;
    await stack.waitForAsyncTasks();
    return Template.fromStack(stack);
}

/** Every Kubernetes object the template applies, parsed from the serialized manifests. */
function kubernetesObjects(template: Template): Record<string, any>[] {
    return Object.values(template.findResources('Custom::AWSCDK-EKS-KubernetesResource')).flatMap(resource => {
        const manifest = resource.Properties.Manifest;
        const json = typeof manifest === 'string' ? manifest :
            manifest['Fn::Join'][1].map((part: unknown) => typeof part === 'string' ? part : 'resolved-value').join('');
        return JSON.parse(json);
    });
}

function cloudWatchAddOn(template: Template) {
    const addons = template.findResources('AWS::EKS::Addon', { Properties: { AddonName: 'amazon-cloudwatch-observability' } });
    expect(Object.keys(addons)).toHaveLength(1);
    return Object.values(addons)[0];
}

function env(container: { env: { name: string, value?: string }[] }) {
    return Object.fromEntries(container.env.map(entry => [entry.name, entry.value]));
}

test('the native pattern is unchanged when Omni onboarding is absent or disabled', async () => {
    const absent = await synthesizeNative();
    const disabled = await synthesizeNative({ omniOnboarding: { enabled: false, namespace: 'ignored' } });
    expect(disabled.toJSON()).toEqual(absent.toJSON());
    expect(cloudWatchAddOn(absent).Properties.ConfigurationValues).toBe('{}');
    expect(kubernetesObjects(absent).filter(object => object.metadata?.labels?.['app.kubernetes.io/part-of'] === 'omni-sample'))
        .toHaveLength(0);
});

