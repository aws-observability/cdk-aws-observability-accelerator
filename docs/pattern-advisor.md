# Use the pattern explorer with an AI agent

Ask your assistant which EKS example fits, then inspect the dashboard, prerequisites, validation and cleanup steps for the returned pattern. The local Model Context Protocol (MCP) server reads the same catalog and runs the same matching rules as the website. Pattern discovery works without AWS credentials.

## Where the AI runs

The website resolves each description locally using catalog matching rules. Model inference happens when you use an AI assistant with MCP. Your assistant’s configured model interprets the conversation. It may run on your machine or at your model provider, depending on your client. The Node server runs on your machine and provides two read-only tools over stdio. The model receives the tool results through your client.

For example, Claude Desktop on your laptop hosts the MCP client. It starts `node /absolute/path/to/cdk-aws-observability-accelerator/tools/pattern-advisor/server.mjs` as a second process on that laptop. Claude Desktop communicates with the server over stdin and stdout, and uses its configured Claude model at Anthropic. The server identifies itself as `eks-observability-patterns`.

## Connect a local MCP client

Clone this repository and use the Node.js version in its `.nvmrc`. From the repository root, install the adapter’s dependencies.

```bash
npm ci --prefix tools/pattern-advisor
```

### Claude Code

From the repository root, register the server with Claude Code for this project.

```sh
claude mcp add --scope local --transport stdio eks-observability -- node "$PWD/tools/pattern-advisor/server.mjs"
claude mcp get eks-observability
```

The connection status should be `Connected`. Start `claude` in this checkout and ask it to use the `eks-observability` tools. On connection, Claude Code discovers the two tool schemas. For a new Auto Mode cluster with Grafana, `recommend_patterns` returns the pattern ID. `get_pattern` then returns that pattern’s dashboard URL, guide, prerequisites and commands from `docs/patterns.json`. Claude Code adds the tool result to the conversation it supplies to its configured model. [Claude Code MCP guide](https://code.claude.com/docs/en/mcp)

### Other MCP clients

Add the server to a client that supports MCP over standard input and output. Set `args` to the absolute location of your checkout. For clients that use a different configuration format, choose the **stdio** transport, the **node** executable and the same file as its argument.

```json
{
  "mcpServers": {
    "eks-observability": {
      "command": "node",
      "args": ["/absolute/path/to/cdk-aws-observability-accelerator/tools/pattern-advisor/server.mjs"]
    }
  }
}
```

Try asking **“I need a new EKS Auto Mode cluster with AMP and Grafana. Which pattern fits, what will its dashboard look like, and what do I need first?”** The expected ID is `single-new-eks-automode-opensource-observability`. The plan links to its dashboard example and identifies the Managed Grafana workspace and token you supply.

## Available tools

| Tool | Result |
| --- | --- |
| `recommend_patterns` | Accepts a description or explicit cluster, compute, destination and account constraints. Returns matching IDs and a clarifying question when needed. An empty request lists the catalog. |
| `get_pattern` | Accepts a released pattern ID. Returns its guide, preview when available, prerequisites, ownership, cost drivers and commands for an operator to run. |

The browser matches requests locally. An MCP client can interpret the conversation with its configured model and pass structured constraints to the same matcher. Both paths return commands as text. Before running a command, follow the guide’s prerequisites and select the intended AWS account, Region and Kubernetes context.

## Read the catalog directly

The [published pattern catalog](patterns.json) includes every CDK entry point in this checkout. Clients can resolve the guide and preview paths relative to the site root. For a release-specific catalog, read `docs/patterns.json` from its Git tag.
