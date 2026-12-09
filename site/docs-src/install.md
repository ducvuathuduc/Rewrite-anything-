---
title: Install
summary: Install Twinport from a local checkout and connect it to Claude Code, Codex, Cursor or an MCP client.
---

# Install

Start with the [CLI setup](#cli) so your agent can find `twinport-mcp` on its path. Use an absolute path when a command refers to a local clone.

## Claude Code

Add your Twinport clone as a marketplace, then install its plugin. Substitute your clone path for `<repo>`.

The local install is verified in the [Claude Code transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/claude-2026-12-09.txt). The placeholder command block is **not run** as shown.

~~~bash
claude plugin marketplace add "<repo>"
claude plugin install twinport@twinport
~~~

The GitHub marketplace form is **not verified**. Open a new Claude Code session and find the `port` skill and Twinport MCP tools.

## Codex

### Plugin

Add your Twinport clone as a marketplace, then install its plugin. Substitute your clone path for `<repo>`.

The local install is verified in the [Codex plugin transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/codex-plugin-2026-12-09.txt). The placeholder command block is **not run** as shown.

~~~bash
codex plugin marketplace add "<repo>"
codex plugin add twinport@twinport
~~~

The GitHub marketplace form is **not verified**.

### Repo-local skills

From your project root, create `.agents/skills` and copy the Twinport skill directories into it. Substitute your Twinport clone path for `<repo>`.

The local setup is verified in the [Codex repo-local transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/codex-agents-skills-2026-12-09.txt). This portable command block is **not run** as shown.

~~~powershell
New-Item -ItemType Directory -Force .agents/skills | Out-Null
Copy-Item -Recurse "<repo>/plugins/codex/skills/*" .agents/skills/
codex mcp add twinport -- twinport-mcp
~~~

Copy the Twinport parity block from `plugins/codex/AGENTS.md` into your own `AGENTS.md`. Keep the rest of your project instructions.

## Cursor

Add the Twinport entry to your project configuration or your user configuration. Set `SIE_API_KEY` in your environment if you use SIE.

### Project configuration

Merge this entry into `.cursor/mcp.json` in your project. See the [Cursor project transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/cursor-2026-12-09.txt).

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

Approve the server and list its tools. The transcript records both commands. This command block is **not run** in the site's command index.

~~~bash
cursor-agent mcp enable twinport
cursor-agent mcp list-tools twinport
~~~

### Global configuration

Merge this entry into `~/.cursor/mcp.json` to use the server across projects. Global configuration and Cursor plugin directory loading are **not verified**.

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

The command is **not run** in the site's command index.

~~~bash
claude mcp add twinport -- twinport-mcp
~~~

For another stdio client, set the command to `twinport-mcp` with no arguments. Pass keys through environment variables.

## CLI

From your Twinport clone, build and pack the local package. Install the tarball to put `twinport` and `twinport-mcp` on your path.

The global install below was **not run**. The [local package transcript](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/install/cli-mcp-2026-12-09.txt) verifies a prefixed install.

~~~bash
npm ci
npm run build
npm pack
npm install -g ./inferathon-migration-agent-0.1.0.tgz
~~~

Registry installation and `npx twinport` are **not verified**.
