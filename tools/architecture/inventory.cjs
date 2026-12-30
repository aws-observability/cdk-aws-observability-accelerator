/* Synthesize the documented configurations without contacting an AWS account.
 * Run from the checkout root with Node.js 24 and the locked npm dependencies. */
"use strict";
require("ts-node/register");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { mock } = require("node:test");
const { setImmediate: afterMicrotasks } = require("node:timers/promises");
const { App } = require("aws-cdk-lib");
const { Vpc } = require("aws-cdk-lib/aws-ec2");
const { EksBlueprint, HelmAddOn, utils } = require("@aws-quickstart/eks-blueprints");
const { CoreAddOn } = require("@aws-quickstart/eks-blueprints/dist/addons/core-addon");
const imported = require("@aws-quickstart/eks-blueprints/dist/cluster-providers/import-cluster-provider");
const yaml = require("@aws-quickstart/eks-blueprints/dist/utils/yaml-utils");
const parameters = require("../../lib/multi-acc-new-eks-mixed-observability-pattern/get-ssm-securestring");
const { load } = require("js-yaml");

const root = path.resolve(__dirname, "../..");
const output = path.join(root, "docs/assets/architecture/stack-inventory.json");
const catalog = require("../../docs/patterns.json").patterns;
const account = "111111111111";
const region = "us-west-2";
const vpcId = "vpc-0123456789abcdef0";
const clusterScoped = new Set([
    "ClusterRole",
    "ClusterRoleBinding",
    "ClusterSecretStore",
    "Namespace",
    "IngressClass",
    "StorageClass",
    "CustomResourceDefinition",
    "ClusterIssuer",
    "PriorityClass",
]);
const context = require("../../cdk.json").context;
const pipelineContext = {
    prodEnv1: { account: "222222222222", region },
    prodEnv2: { account: "333333333333", region: "us-east-2" },
    monitoringEnv: { account: "444444444444", region },
    pipelineEnv: { account, region },
};

function configureLookups() {
    Object.assign(process.env, {
        CDK_DEFAULT_ACCOUNT: account,
        CDK_DEFAULT_REGION: region,
        COA_ACCOUNT_ID: account,
        COA_AWS_REGION: region,
        COA_PIPELINE_REGION: region,
        COA_AMG_ENDPOINT_URL: "https://grafana.example.com",
        COA_AMP_WORKSPACE_NAME: "observability-amp-Workspace",
    });
    HelmAddOn.validateHelmVersions = false;
    utils.logger.settings.minLevel = 6;
    mock.method(CoreAddOn.prototype, "provideVersion", async function (version) {
        return this.provideDefaultAutoVersion(version);
    });
    // These add-ons apply documents from vendor URLs. Preserve the reference as a
    // unit of installation rather than publishing a made-up Kubernetes workload.
    mock.method(yaml, "loadExternalYaml", (url) => [
        {
            apiVersion: "inventory.example/v1",
            kind: "ExternalManifestReference",
            metadata: { name: "vendor-manifest" },
            source: url,
        },
    ]);
    mock.method(imported, "describeCluster", async () => ({
        name: "existing-cluster",
        version: context["eks.version"] || "1.35",
        endpoint: "https://eks.example.com",
        identity: { oidc: { issuer: "https://oidc.example.com/id/EXAMPLE" } },
        resourcesVpcConfig: { vpcId, clusterSecurityGroupId: "sg-0123456789abcdef0" },
    }));
    mock.method(Vpc, "fromLookup", (scope, id) =>
        Vpc.fromVpcAttributes(scope, id, {
            vpcId,
            availabilityZones: [region + "a", region + "b"],
        }),
    );
    const values = {
        "/cdk-accelerator/cdk-context": { context: pipelineContext },
        "/cdk-accelerator/amg-info": {
            amg: {
                workspaceIAMRoleARN: "arn:aws:iam::444444444444:role/grafana",
                workspaceURL: "https://grafana.example.com",
            },
        },
        "/cdk-accelerator/pipeline-git-info": {
            pipelineSource: {
                gitOwner: "example",
                gitRepoName: "example",
                gitBranch: "main",
            },
        },
    };
    mock.method(parameters, "getSSMSecureString", async (name) => {
        assert(Object.hasOwn(values, name), "Unknown pipeline input " + name);
        return JSON.stringify(values[name]);
    });
}

function installations() {
    const entries = [];
    const primary = new Map(catalog.map((p) => [p.guide.split("/").filter(Boolean).at(-1), p.id]));
    const guideDir = path.join(root, "docs/patterns");
    for (const dir of fs.readdirSync(guideDir, { withFileTypes: true }).filter((d) => d.isDirectory())) {
        const dirPath = path.join(guideDir, dir.name);
        for (const file of fs.readdirSync(dirPath).filter((f) => f.endsWith(".md"))) {
            const body = fs.readFileSync(path.join(dirPath, file), "utf8");
            const guide = path.basename(file, ".md");
            const base = body.match(/^advisor_base:\s*"([^"]+)"/m);
            const pattern = base ? base[1] : primary.get(guide);
            assert(pattern, "No CDK entry point for " + file);
            const overrides = {};
            // Option guides name the CDK context they document, for example
            // advisor_context: '{"networkFlowMonitor":{"enabled":true}}'.
            const documented = body.match(/^advisor_context:\s*'(\{.*\})'\s*$/m);
            if (documented) Object.assign(overrides, JSON.parse(documented[1]));
            else if (base) {
                const flags = new Set(
                    [...body.matchAll(/"([a-z]+\.pattern\.enabled)"\s*:\s*true/g)].map((m) => m[1]),
                );
                assert.equal(flags.size, 1, "Expected one enabled extension in " + file);
                overrides[[...flags][0]] = true;
            }
            // The first Flux example is the guide's deployment. Later examples
            // in the same guide can demonstrate optional combinations of dashboards.
            if (body.includes('"fluxRepository"')) {
                const flux = body.match(/^([ \t]*)"fluxRepository"\s*:\s*(\{[\s\S]*?^\1\})/m);
                assert(flux, "Cannot read documented Flux repository in " + file);
                overrides.fluxRepository = JSON.parse(flux[2]);
            }
            // A guide that deploys a catalog pattern is recorded under its catalog ID.
            // Workload guides share a pattern, so each keeps its own guide name.
            entries.push({ guide, key: base ? guide : pattern, pattern, overrides });
        }
    }
    return entries.sort((a, b) => a.guide.localeCompare(b.guide, "en"));
}

function manifestText(value) {
    if (typeof value === "string") return value;
    // CDK serializes Kubernetes resources as Fn::Join when their fields contain tokens.
    const [separator, parts] = value["Fn::Join"];
    return parts.map((p) => (typeof p === "string" ? p : "CDK-reference")).join(separator);
}

function addTemplate(group, template) {
    for (const resource of Object.values(template.Resources || {})) {
        const type = resource.Type,
            props = resource.Properties || {};
        group.types[type] = (group.types[type] || 0) + 1;
        if (type === "Custom::AWSCDK-EKS-FargateProfile") {
            const profile = props.Config;
            const role = template.Resources[profile.podExecutionRoleArn["Fn::GetAtt"][0]];
            const policies = role.Properties.ManagedPolicyArns.map((arn) =>
                manifestText(arn).split("/").at(-1),
            ).sort();
            group.profiles.push({
                name:
                    profile.fargateProfileName ||
                    (profile.selectors.some((s) => s.namespace === "default")
                        ? "Default namespace profile"
                        : "Observability namespace profile"),
                namespaces: profile.selectors.map((s) => s.namespace).sort(),
                policies,
            });
        }
        if (type === "AWS::EKS::Addon") group.addons.add(props.AddonName);
        if (type === "Custom::AWSCDK-EKS-HelmChart") {
            group.charts.add([props.Chart, props.Namespace || "default"].join(" · "));
        }
        if (type !== "Custom::AWSCDK-EKS-KubernetesResource") continue;
        for (const item of JSON.parse(manifestText(props.Manifest))) {
            if (item.kind === "ExternalManifestReference") {
                group.vendor.add(item.source);
                continue;
            }
            const ns = clusterScoped.has(item.kind) ? undefined : item.metadata?.namespace || "default";
            const name = item.metadata?.name || item.metadata?.generateName || "";
            if (item.kind === "Kustomization") group.kustomizations.add(item.spec.path);
            group.objects.add(item.kind + " · " + (ns ? ns + "/" : "") + name);
            if (item.kind !== "OpenTelemetryCollector") continue;
            const config = typeof item.spec.config === "string" ? load(item.spec.config) : item.spec.config;
            const pipelines = config.service.pipelines;
            for (const [signal, pipeline] of Object.entries(pipelines)) {
                const jobs = pipeline.receivers.flatMap(
                    (receiver) => config.receivers[receiver]?.config?.scrape_configs || [],
                );
                const scrapeTargets = {};
                for (const job of jobs) {
                    const fixed = (job.static_configs || []).flatMap((discovery) => discovery.targets || []);
                    const dns = (job.dns_sd_configs || []).flatMap((discovery) =>
                        discovery.names.map((host) => (discovery.port ? host + ":" + discovery.port : host)),
                    );
                    if (fixed.length || dns.length) scrapeTargets[job.job_name] = [...fixed, ...dns].sort();
                }
                group.pipelines.push({
                    name,
                    namespace: ns || "default",
                    mode: item.spec.mode || "deployment",
                    signal,
                    receivers: pipeline.receivers,
                    scrapeJobs: jobs.map((job) => job.job_name).sort(),
                    scrapeTargets,
                    processors: pipeline.processors || [],
                    exporters: pipeline.exporters,
                });
            }
        }
    }
}

async function describe(entry, directory) {
    // Start a fresh app for each guide so its flags cannot leak into other patterns.
    const app = new App({
        autoSynth: false,
        outdir: directory,
        context: {
            ...structuredClone(context),
            "existing.cluster.name": "existing-cluster",
            "existing.kubectl.rolename": "kubectl-role",
            "parent.hostedzone.name": "example.com",
            "dev.subzone.name": "cost.example.com",
            ["hosted-zone:account=" + account + ":domainName=example.com:region=" + region]: {
                Id: "/hostedzone/ZEXAMPLE",
                Name: "example.com.",
            },
            ...entry.overrides,
        },
    });
    const bin = fs.readFileSync(path.join(root, "bin", entry.pattern + ".ts"), "utf8");
    const source = [...bin.matchAll(/from ['"](\.\.\/lib\/[^'"]+)['"]/g)]
        .map((m) => m[1])
        .find((s) => !s.includes("/common/"));
    assert(source, entry.pattern);
    const importedPattern = require(path.resolve(root, "bin", source));
    const Pattern = importedPattern.default || importedPattern.PipelineMultiEnvMonitoring;
    const stackId = bin.match(/app,\s*['"]([^'"]+)['"]/)?.[1];
    if (Pattern.prototype.buildAsync) await new Pattern().buildAsync(app, stackId);
    else new Pattern(app, stackId);
    const blueprints = app.node.findAll().filter((n) => n instanceof EksBlueprint);
    assert(blueprints.length > 0, entry.guide);
    await Promise.all(blueprints.map((b) => b.waitForAsyncTasks()));
    // The pipeline builder attaches its stages when the blueprint promises resolve.
    await afterMicrotasks();
    const assembly = app.synth();
    const title = catalog.find((p) => p.id === entry.pattern).title;
    const expected = "AWS CDK Observability Accelerator - " + title;
    const primaryStacks = assembly.stacks.filter(
        (stack) => stack.template.Description?.split(" Blueprints tracking (")[0] === expected,
    );
    assert.equal(
        primaryStacks.length, 1, "The primary stack description must match the catalog title: " + entry.guide,
    );
    const groups = new Map();
    function visit(dir, scope) {
        for (const name of fs.readdirSync(dir).sort()) {
            const file = path.join(dir, name);
            if (name.startsWith("assembly-") && fs.statSync(file).isDirectory()) {
                const part = name.includes("prod1")
                    ? "Production · AMP"
                    : name.includes("prod2")
                      ? "Production · CloudWatch"
                      : "Monitoring";
                visit(file, part);
            } else if (name.endsWith(".template.json")) {
                if (!groups.has(scope))
                    groups.set(scope, {
                        types: {},
                        charts: new Set(),
                        addons: new Set(),
                        objects: new Set(),
                        vendor: new Set(),
                        kustomizations: new Set(),
                        pipelines: [],
                        profiles: [],
                    });
                addTemplate(groups.get(scope), JSON.parse(fs.readFileSync(file, "utf8")));
            }
        }
    }
    const multi = entry.pattern.startsWith("multi-");
    visit(directory, multi ? "Pipeline" : "Workload");
    assert.equal(groups.size, multi ? 4 : 1, entry.guide);
    return [...groups].map(([scope, g]) => ({
        scope,
        profiles: g.profiles.sort((a, b) => a.namespaces.join().localeCompare(b.namespaces.join(), "en")),
        types: Object.fromEntries(Object.entries(g.types).sort()),
        addons: [...g.addons].sort(),
        charts: [...g.charts].sort(),
        objects: [...g.objects].sort(),
        vendor: [...g.vendor].sort(),
        kustomizations: [...g.kustomizations].sort(),
        pipelines: g.pipelines.sort((a, b) => (a.name + a.signal).localeCompare(b.name + b.signal, "en")),
    }));
}

async function main() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "eks-inventory-"));
    try {
        configureLookups();
        const entries = installations();
        const patterns = {};
        for (const entry of entries) {
            patterns[entry.key] = await describe(entry, path.join(temp, entry.guide));
            process.stdout.write(entry.guide + "\n");
        }
        const result =
            JSON.stringify(
                { blueprints: require("@aws-quickstart/eks-blueprints/package.json").version, patterns },
                null,
                2,
            ) + "\n";
        if (process.argv.includes("--check")) {
            assert(
                fs.readFileSync(output, "utf8") === result,
                "The published inventory differs from CDK. Regenerate it with node tools/architecture/inventory.cjs.",
            );
        } else fs.writeFileSync(output, result);
        console.log(entries.length + " CDK configurations verified.");
    } finally {
        mock.restoreAll();
        fs.rmSync(temp, { recursive: true, force: true });
    }
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
