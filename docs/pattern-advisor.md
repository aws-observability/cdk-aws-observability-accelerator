---
title: Connect your AI assistant
description: Give Claude Code, Codex, Kiro, or a Kiro Crew worker the same EKS patterns and dashboard examples you can explore on this site.
---

# Use the pattern explorer with an AI agent

## Where the AI runs

The website matches descriptions in your browser. Available Amazon EKS patterns return a dashboard and CDK commands. Requests for planned self-managed AI, Bedrock, AgentCore or AIOps patterns return the relevant roadmap. In an assistant session, your client sends the conversation and tool results to its configured model. The client starts a small Node.js MCP server over standard input and output on the machine running the client or Crew worker.

![How an assistant gets EKS pattern context](images/architecture/assistant-workflow.svg)

The server identifies itself as `eks-observability-patterns`. It returns metadata and commands for released stacks. A guide or planned result includes its published URL and delivery status. Pattern discovery requires Node.js and the catalog in your checkout. AWS credentials are only needed later for operations such as deploying a stack.

## Connect a local MCP client

### Install the pattern advisor

On the computer that runs your assistant, open a terminal with Git and Node.js 24 available. For Kiro Crew, use a terminal on the Crew gateway host. Clone the repository and enter the checkout.

```bash
git clone https://github.com/aws-observability/cdk-aws-observability-accelerator.git
cd cdk-aws-observability-accelerator
```

<!-- advisor-preview-checkout -->

If you use nvm, these commands install and select the Node.js version in `.nvmrc`. You can also install Node.js 24 using the official installer. This project tests the advisor on Node.js 24, and its package accepts 22.13 or later. [Node.js downloads](https://nodejs.org/en/download/)

```bash
nvm install
nvm use
```

The official Linux x64 Node.js 24 binary requires glibc 2.28 or later. On an older host, run the client and advisor together in a supported development environment. [Node.js platform support](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list)

From the checkout, install the advisor's locked dependencies and run its connection test. The test opens a real MCP connection and asks for a pattern.

```bash
node --version
npm ci --prefix tools/pattern-advisor
npm test --prefix tools/pattern-advisor
```

For clients that ask for an executable and arguments, print the absolute paths on this machine. Use the first output as the command and the second as its single argument.

```bash
node -p "process.execPath"
node -p "require('node:path').resolve('tools/pattern-advisor/server.mjs')"
```

### Claude Code

Check that `claude --version` works in this terminal. On macOS with Homebrew, install the client with `brew install --cask claude-code`. The installer guide also covers Linux and Windows. [Claude Code installation](https://code.claude.com/docs/en/setup)

After [installing the advisor](#install-the-pattern-advisor), run these commands from the repository root to register this checkout.

```bash
claude mcp add --scope local --transport stdio eks-observability -- node "$PWD/tools/pattern-advisor/server.mjs"
claude mcp get eks-observability
```

Check that the status is **Connected**. Open `claude` in the checkout and use `/mcp` to inspect the tools. Claude Code launches the local Node process and sends its results to the model configured for the session. [Claude Code MCP guide](https://code.claude.com/docs/en/mcp)

### Codex

If you need the CLI, install Codex with npm and verify the executable. [Codex CLI installation](https://github.com/openai/codex#quickstart)

```bash
npm install -g @openai/codex
codex --version
```

After [installing the advisor](#install-the-pattern-advisor), run these commands from the repository root to register it with Codex.

```bash
codex mcp add eks-observability -- node "$PWD/tools/pattern-advisor/server.mjs"
codex mcp get eks-observability
```

Start `codex` and use `/mcp` to verify the server and tool list. The CLI stores this registration in your user configuration. Keep the checkout at that path while using the server. [Codex MCP guide](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

### Kiro

Install the Kiro IDE for your operating system and open the [accelerator checkout](#install-the-pattern-advisor) as a workspace. [Kiro downloads](https://kiro.dev/downloads/)

In the workspace's `.kiro/settings/mcp.json`, add `eks-observability` under `mcpServers`. Replace the sample path below with the server path printed during installation and merge the entry with any existing servers.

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

Use Kiro's MCP Servers panel to check the connection and inspect the tool list. If the IDE cannot find `node`, set `command` to the absolute path of the Node executable. [Kiro MCP configuration](https://kiro.dev/docs/mcp/configuration/)

### Kiro Crew

Install and start Kiro Crew, then run the [clone and npm commands](#install-the-pattern-advisor) on the **Crew gateway host**. [Kiro Crew installation](https://kiro.dev/docs/crew/installation/)

In the Crew dashboard's MCP panel, add a stdio server named `eks-observability` with command `node` and one argument, the absolute path to `server.mjs` on that host. Crew stores its own additions in `~/.kiro/crew/mcp.json`.

Start a new chat and ask the conductor to delegate the pattern lookup to its worker. For a specific bot, add the server to the bot's worker in **Abilities → Added to** and start a new chat with that bot. Ask the worker to list the available advisor tools before trying the prompt below. [Kiro Crew MCP configuration](https://github.com/kirodotdev/KiroCrew/blob/main/docs/architecture/mcp.md) · [Which Crew agents receive a server](https://github.com/kirodotdev/KiroCrew/blob/main/docs/architecture/agent-mcp-and-skill-reach.md)

### Other MCP clients

For a client that launches local stdio servers, use the same command and absolute argument shown under Kiro in that client's configuration format. The client process must be able to read the checkout and start Node.js.

## Follow a guide in your assistant

1. Describe your EKS workload on the [accelerator home page](index.md) and select **Ask about this pattern**. A guide opened directly has the same **Use this guide with an AI assistant** control.
2. Copy the prompt and paste it into your configured client. A pattern prompt names the exact catalog ID and the walkthrough in your checkout. Signal prompts start with the query, log group or trace receiver relevant to the [metrics](metrics.md), [logs](logs.md) or [traces](tracing.md) guide.
3. Use the returned guide and verification steps to decide what to run. The local advisor reads the catalog. You supply any measurements or command output you want your assistant to interpret.

## Try a pattern lookup

> I need a new EKS Auto Mode cluster with AMP and Grafana. Use the accelerator's tools to show me the matching dashboard, what I need first, and how I can verify the deployment.

`recommend_patterns` should return `single-new-eks-automode-opensource-observability`. Ask the assistant to call `get_pattern` with that ID. Look for the dashboard link, the Managed Grafana workspace and service account token prerequisite, and the verification command. You can compare the result with the [Auto Mode guide](patterns/single-new-eks-observability-accelerators/single-new-eks-automode-opensource-observability.md).

## Available tools

| Tool | Result |
| --- | --- |
| `recommend_patterns` | Takes a description or cluster, compute, destination and account constraints. Returns matching IDs and a clarification when needed. An empty request lists the catalog. |
| `get_pattern` | Takes a released pattern ID. Returns its guide, available dashboard preview, prerequisites, ownership, cost drivers, and commands for an operator to run. |

## Read the catalog directly

The [published pattern catalog](patterns.json) describes every CDK entry point in the checkout. Resolve the guide and preview paths relative to the site root. For a release-specific catalog, read `docs/patterns.json` from its Git tag.
