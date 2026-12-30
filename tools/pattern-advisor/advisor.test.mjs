import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { patternPlan, recommend } from "../../docs/assets/explorer/matcher.mjs";

const { patterns } = JSON.parse(await readFile(new URL("../../docs/patterns.json", import.meta.url), "utf8"));
const auto = "single-new-eks-automode-opensource-observability";
const prompt = "I need a new Auto Mode cluster with AMP and Grafana";
const site = "https://aws-observability.github.io/cdk-aws-observability-accelerator/";

test("every CDK entry point is discoverable by its exact ID", async () => {
  const files = await readdir(new URL("../../bin/", import.meta.url));
  assert.deepEqual(patterns.map(p => p.id).sort(), files.filter(f => f.endsWith(".ts")).map(f => f.slice(0,-3)).sort());
  for (const pattern of patterns) {
    assert.deepEqual(recommend(patterns, pattern.id).matches, [pattern]);
    const plan = patternPlan(pattern, site);
    assert.ok(plan.guide.startsWith(site + "patterns/"));
    assert.ok(plan.commands.synth.startsWith("make pattern " + pattern.id + " synth"));
    assert.ok(plan.commands.destroy.startsWith("make pattern " + pattern.id + " destroy"));
  }
});

test("every catalog ID has a deployment inventory record", async () => {
  const file = new URL("../../docs/assets/architecture/stack-inventory.json", import.meta.url);
  const inventory = JSON.parse(await readFile(file, "utf8")).patterns;
  assert.deepEqual(patterns.map(p => p.id).filter(id => !Object.hasOwn(inventory, id)), []);
});

test("plan links are confined to the project guides and their published sections", () => {
  const pattern = patterns[0];
  const plan = patternPlan(pattern, site);
  assert.equal(new URL(plan.validation).hash, "#" + pattern.validation);
  assert.equal(new URL(plan.teardown).origin, new URL(site).origin);
  assert.throws(() => patternPlan({ ...pattern, guide: "/another-project/" }, site), TypeError);
  assert.throws(() => patternPlan({ ...pattern, validation: "unknown section" }, site), TypeError);
});

test("plain language finds the right cluster, compute, and dashboard", () => {
  for (const [request, id] of [
    [prompt, auto],
    ["I already have an EKS cluster and want CloudWatch", "existing-eks-awsnative-observability"],
    ["NVIDIA GPU monitoring with Grafana", "single-new-eks-gpu-opensource-observability"],
    ["Show Kubernetes cost allocation", "single-new-eks-cost-monitoring"],
    ["Prometheus and CloudWatch across multiple accounts", "multi-acc-new-eks-mixed-observability"],
    ["new cluster on Fargate without Grafana", "single-new-eks-awsnative-fargate-observability"],
    ["a new cluster with OpenTelemetry to CloudWatch", "single-new-eks-mixed-observability"],
  ]) {
    const answer = recommend(patterns, request);
    assert.equal(answer.status, "match", request);
    assert.equal(answer.matches[0].id, id);
    assert.ok(answer.matches[0].preview);
  }
});

test("opt-in features select the pattern that ships them and link their guide", () => {
  for (const [request, id, feature] of [
    ["trace my AI agents on EKS", "single-new-eks-agentic-observability", "agent-tracing-langfuse"],
    ["agent sessions in CloudWatch Omni", "single-new-eks-agentic-observability", "agent-sessions-omni"],
    ["pod-to-pod network traffic", "single-new-eks-awsnative-observability", "network-flow-monitor"],
    ["onboard my existing cluster's service into CloudWatch Omni", "existing-eks-awsnative-observability", "omni-onboarding"],
    ["OTel Container Insights on Auto Mode", "single-new-eks-automode-awsnative-observability", "otel-container-insights"],
  ]) {
    const answer = recommend(patterns, request);
    assert.equal(answer.status, "match", request);
    assert.deepEqual(answer.matches.map(match => match.id), [id], request);
    assert.deepEqual(answer.features.map(item => item.id), [feature], request);
    assert.ok(answer.features[0].guide.startsWith("patterns/"), request);
  }
  const otel = recommend(patterns, "OTel Container Insights");
  assert.equal(otel.status, "clarify");
  assert.equal(otel.matches.length, 3);
  assert.equal(recommend(patterns, "existing cluster with Langfuse").status, "unsupported");
});

test("clarifies broad requests and honors answers and explicit exclusions", () => {
  const ask = recommend(patterns, "I need EKS monitoring");
  assert.equal(ask.dimension, "cluster");
  assert.deepEqual(ask.options, ["Existing", "New"]);
  assert.equal(recommend(patterns, "EKS monitoring", { cluster: "Existing", destination: "CloudWatch" }).matches[0].id, "existing-eks-awsnative-observability");
  assert.equal(recommend(patterns, prompt, { cluster: "Existing" }).status, "unsupported");
  assert.equal(recommend(patterns, "new cluster without observability").matches[0].preview, undefined);
});

test("cost wording, negation and unsupported platforms return the right destinations", () => {
  const cost = "Kubecost + AMP";
  const grafana = "AMP + Grafana";
  const adot = "ADOT + CloudWatch";
  // Each row lists every destination the answer may offer, so an extra one fails too.
  for (const [request, status, ...destinations] of [
    // "Cost" alone describes a budget. Only cost monitoring or allocation asks for Kubecost.
    ["low cost cloudwatch setup", "clarify", "CloudWatch"],
    ["lowest cost monitoring for a new cluster with CloudWatch", "clarify", "CloudWatch"],
    ["reduce my costs with CloudWatch on a new cluster", "clarify", "CloudWatch"],
    ["Show Kubernetes cost allocation", "match", cost],
    ["cost-allocation dashboard", "match", cost],
    ["cost monitoring", "match", cost],
    ["track Kubernetes spend", "match", cost],
    ["kube-cost", "match", cost],
    ["cost monitoring with CloudWatch", "clarify", "CloudWatch", cost],
    // Ruling out a service also rules out the destinations that include it.
    ["I do not want grafana", "clarify", "CloudWatch", "Langfuse", adot, cost, "Cluster only"],
    ["I don't want Grafana on a new cluster", "clarify", "CloudWatch", "Langfuse", adot, cost, "Cluster only"],
    ["new cluster with anything but Grafana", "clarify", "CloudWatch", "Langfuse", adot, cost, "Cluster only"],
    ["new cluster, do not use CloudWatch", "clarify", grafana, "Langfuse", cost, "Cluster only"],
    ["not Grafana or CloudWatch on a new cluster", "clarify", "Langfuse", cost, "Cluster only"],
    ["existing cluster not cloudwatch", "match", grafana],
    ["existing cluster without CloudWatch", "match", grafana],
    ["existing clusters, no cloud-watch", "match", grafana],
    ["new cluster without Prometheus", "clarify", "CloudWatch", "Langfuse", adot, "Cluster only"],
    ["cost monitoring without Prometheus", "unsupported"],
    // A "why not" question asks about the service rather than ruling it out.
    ["why not CloudWatch on my existing cluster", "match", "CloudWatch"],
    ["why not use Grafana on Fargate", "match", grafana],
    ["eks-anywhere", "unsupported"],
    ["eks-anywhere with Grafana", "unsupported"],
    ["EKS Anywhere with Grafana", "unsupported"],
    ["eksanywhere with Grafana", "unsupported"],
    ["new-relic with Grafana", "unsupported"],
    ["not EKS-Anywhere, a new cluster with CloudWatch", "clarify", "CloudWatch"],
  ]) {
    const answer = recommend(patterns, request);
    assert.equal(answer.status, status, request);
    assert.deepEqual([...new Set(answer.matches.map(p => p.destination))].sort(), destinations.sort(), request);
  }
});

test("unreleased features and unsupported combinations have no recommendation", () => {
  for (const request of ["Datadog with Grafana", "AWS Lambda with CloudWatch", "managed Prometheus scraping on EKS", "new Auto Mode with Kubecost", "existing EKS Fargate", "single-new-eks-invented"]) {
    const answer = recommend(patterns, request);
    assert.equal(answer.status, "unsupported", request);
    assert.deepEqual(answer.matches, []);
  }
  assert.equal(recommend(patterns, "tell me a joke").status, "unrecognized");
});

test("AI workload guides expose availability without returning an unrelated stack", () => {
  for (const [request, guide, status] of [
    ["Trace my agent on Bedrock AgentCore", "agentcore/", "planned"],
    ["Monitor a Bedrock model", "managed-ai/#amazon-bedrock-model-invocations", "planned"],
    ["Investigate an alert with AWS Ops Agent", "aiops/", "planned"],
    ["Greenlight on EKS", "self-managed-ai/#training-serving-and-agents-on-the-roadmap", "planned"],
    ["Trainium with Grafana", "self-managed-ai/#training-serving-and-agents-on-the-roadmap", "planned"],
    ["Self-managed AI", "self-managed-ai/", "guide"],
    ["Trace my agent", "#start", "guide"],
    ["Managed AI observability", "managed-ai/", "planned"],
  ]) {
    const answer = recommend(patterns, request);
    assert.equal(answer.status, status, request);
    assert.equal(answer.resource.guide, guide);
    assert.deepEqual(answer.matches, []);
  }
  assert.equal(recommend(patterns, "Self-managed AI on NVIDIA GPUs").matches[0].id, "single-new-eks-gpu-opensource-observability");
});

test("a real stdio MCP client gets the browser result and a read-only plan", async t => {
  const client = new Client({ name: "explorer-integration-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("server.mjs", import.meta.url))] }));
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), ["get_pattern", "recommend_patterns"]);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
  const answer = await client.callTool({ name: "recommend_patterns", arguments: { request: prompt } });
  assert.equal(answer.structuredContent.status, "match");
  assert.equal(answer.structuredContent.matches[0].id, recommend(patterns, prompt).matches[0].id);
  const managed = await client.callTool({ name: "recommend_patterns", arguments: { request: "Observe my AgentCore agent" } });
  assert.equal(managed.structuredContent.resource.guide, site + "agentcore/");
  assert.deepEqual(managed.structuredContent.matches, []);
  const plan = await client.callTool({ name: "get_pattern", arguments: { id: auto } });
  const pattern = patterns.find(entry => entry.id === auto);
  assert.deepEqual(plan.structuredContent, { ...patternPlan(pattern, site), dashboard: new URL(pattern.preview.image, site).href });
  const invalid = await client.callTool({ name: "get_pattern", arguments: { id: "invented-stack" } });
  assert.ok(invalid.isError);
});
