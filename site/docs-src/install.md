---
title: Install
summary: Install Twinport from a local checkout and connect it to Claude Code, Codex, Cursor or an MCP client.
---

# Install

Start with the [CLI setup](#cli), because every agent below finds `twinport-mcp` on your path. When a command points at a local clone, use an absolute path.

## Claude Code

Add your Twinport clone as a marketplace, then install the plugin. Replace `<repo>` with the path to your clone.

The [Claude Code transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/claude-2026-12-09.txt) verifies the local install. The command block below uses a placeholder, so it is **not run** as shown.

~~~bash
claude plugin marketplace add "<repo>"
claude plugin install twinport@twinport
~~~

Installing from the GitHub marketplace is **not verified**. Open a new Claude Code session and check that the `port` skill and the Twinport MCP tools are listed.

## Codex

### Plugin

Add your Twinport clone as a marketplace, then install the plugin. Replace `<repo>` with the path to your clone.

The [Codex plugin transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/codex-plugin-2026-12-09.txt) verifies the local install. The command block below uses a placeholder, so it is **not run** as shown.

~~~bash
codex plugin marketplace add "<repo>"
codex plugin add twinport@twinport
~~~

Installing from the GitHub marketplace is **not verified**.

### Repo-local skills

From your project root, create `.agents/skills` and copy the Twinport skill folders into it. Replace `<repo>` with the path to your Twinport clone.

The [Codex repo-local transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/codex-agents-skills-2026-12-09.txt) verifies this setup. The portable command block below is **not run** as shown.

~~~powershell
New-Item -ItemType Directory -Force .agents/skills | Out-Null
Copy-Item -Recurse "<repo>/plugins/codex/skills/*" .agents/skills/
codex mcp add twinport -- twinport-mcp
~~~

Then copy the Twinport parity block from `plugins/codex/AGENTS.md` into your own `AGENTS.md`, and keep the rest of your project instructions.

## Cursor

Add the Twinport entry to your project configuration or to your user configuration. If you use SIE, set `SIE_API_KEY` in your environment.

### Project configuration

Merge this entry into `.cursor/mcp.json` in your project. The [Cursor project transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/cursor-2026-12-09.txt) records the result.

```json
{
  "mcpServers": {
    "twinport": {
      "command": "twinport-mcp",
      "args": [],
      "env": {
        "SIE_API_KEY": "${env:SIE_API_KEY}"
      }
    }
  }
}
```

Approve the server and list its tools with the two commands below. The transcript records both, but the site's command index marks this block **not run**.

~~~bash
cursor-agent mcp enable twinport
cursor-agent mcp list-tools twinport
~~~

### Global configuration

To use the server in every project, merge this entry into `~/.cursor/mcp.json`. Global configuration and Cursor plugin folder loading are **not verified**.

```json
{
  "mcpServers": {
    "twinport": {
      "command": "twinport-mcp",
      "args": [],
      "env": {
        "SIE_API_KEY": "${env:SIE_API_KEY}"
      }
    }
  }
}
```

## MCP

Add Twinport as a stdio server. The [local install transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/cli-mcp-2026-12-09.txt) records Claude Code connecting to it.

The site's command index marks this command **not run**.

~~~bash
claude mcp add twinport -- twinport-mcp
~~~

In any other stdio client, set the command to `twinport-mcp` with no arguments. Pass keys through environment variables.

## CLI

In your Twinport clone, build and pack the package, then install the tarball. That puts `twinport` and `twinport-mcp` on your path.

The global install below is **not run**. The [local package transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/cli-mcp-2026-12-09.txt) verifies an install into a separate prefix.

~~~bash
npm ci
npm run build
npm pack
npm install -g ./inferathon-migration-agent-0.1.0.tgz
~~~

Installing from the npm registry and `npx twinport` are **not verified**.
