import { readFile } from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { choices, dimensions, patternPlan, recommend } from "../../docs/assets/explorer/matcher.mjs";

const { patterns } = JSON.parse(await readFile(new URL("../../docs/patterns.json", import.meta.url), "utf8"));
const site = "https://aws-observability.github.io/cdk-aws-observability-accelerator/";
const server = new McpServer({ name: "eks-observability-patterns", version: "1.0.0" });
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const filters = Object.fromEntries(Object.keys(dimensions).map(key => [key, z.enum(choices(patterns, key)).optional()]));

function response(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

server.registerTool("recommend_patterns", {
  description: "Find a released EKS CDK pattern or a guide for self-managed AI, managed AI or AIOps. Guide and planned results link to documentation. Pass known constraints and ask for clarification when several stacks fit.",
  inputSchema: { request: z.string().max(1200).optional(), ...filters },
  annotations,
}, async ({ request = "", ...constraints }) => {
  const { matches, ...result } = recommend(patterns, request, constraints);
  if (result.resource) {
    result.resource = { ...result.resource, guide: new URL(result.resource.guide, site).href };
  }
  return response({ ...result, matches: matches.map(({ id, title, description }) => ({ id, title, description })) });
});

server.registerTool("get_pattern", {
  description: "Get the exact guide, prerequisites, dashboard example, validation and cleanup commands for a shipped pattern. The returned commands are for the operator to run.",
  inputSchema: { id: z.enum(patterns.map(pattern => pattern.id)) },
  annotations,
}, async ({ id }) => {
  const pattern = patterns.find(entry => entry.id === id);
  return response({ ...patternPlan(pattern, site), dashboard: pattern.preview ? new URL(pattern.preview.image, site).href : null });
});

await server.connect(new StdioServerTransport());
