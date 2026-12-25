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

