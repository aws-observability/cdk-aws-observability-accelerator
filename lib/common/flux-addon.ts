import { addons, ClusterInfo, FluxGitRepo } from '@aws-quickstart/eks-blueprints';
import { FluxGitRepository } from '@aws-quickstart/eks-blueprints/dist/addons/fluxcd/gitrepository';
import { FluxKustomization } from '@aws-quickstart/eks-blueprints/dist/addons/fluxcd/kustomization';
import { Construct } from 'constructs';

/**
 * Blueprints 1.19 generates v1beta2 manifests for a chart that serves v1.
 * Remove this adapter when the upstream add-on emits both v1 APIs with the same
 * manifest construct IDs and chart → GitRepository → Kustomization dependencies.
 * Flux tracked both beta API removals in https://github.com/fluxcd/flux2/issues/5711.
 */
export class FluxCDAddOn extends addons.FluxCDAddOn {
    constructor(private readonly repo: FluxGitRepo) {
        super();
    }

    override async deploy(clusterInfo: ClusterInfo): Promise<Construct> {
        const chart = await super.deploy(clusterInfo);
        const { name, repository, secretRefName, syncInterval, values } = this.repo;
        const namespace = this.repo.namespace ?? this.props.namespace!;
        const source = new FluxGitRepository(repository).generate(name, namespace, syncInterval ?? '5m0s', secretRefName ?? '');
        source.apiVersion = 'source.toolkit.fluxcd.io/v1';
        const gitRepository = clusterInfo.cluster.addManifest(this.props.name + 'gitrepository' + name, source);
        gitRepository.node.addDependency(chart);

        const kustomizations = this.repo.kustomizations ?? [{ kustomizationPath: '.' }];
        kustomizations.forEach((config, index) => {
            const manifest = new FluxKustomization().generate(
                name + '-' + index, name, namespace, config.syncInterval ?? '5m0s', config.prune ?? true,
                config.timeout ?? '1m', values ?? {}, config.kustomizationPath, config.kustomizationTargetNamespace
            );
            manifest.apiVersion = 'kustomize.toolkit.fluxcd.io/v1';
            const kustomization = clusterInfo.cluster.addManifest(this.props.name + 'kustomization' + name + index, manifest);
            kustomization.node.addDependency(gitRepository);
        });
        return chart;
    }
}
