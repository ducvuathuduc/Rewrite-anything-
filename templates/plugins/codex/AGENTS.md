# {{product}} parity workflow

Copy the block below into the repository's `AGENTS.md` so Codex follows the parity workflow.

<!-- {{plugin}}:parity:start -->
A port lands only when the {{product}} parity gate returns verdict `parity`.

### Plan the module

```sh
{{plugin}} plan --pair "typescript->go" --repo .
```

### Record the source behavior

```sh
{{plugin}} record --pair "typescript->go" --unit addDays --config {{plugin}}.config.json
```

### Port one unit

```sh
{{plugin}} port --pair "typescript->go" --unit addDays --port-dir port
```

### Replay the trace against the port

```sh
{{plugin}} replay --pair "typescript->go" --unit addDays --trace traces/addDays.trace.jsonl --port-dir port
```

### Fuzz the unit

```sh
{{plugin}} fuzz --pair "typescript->go" --unit addDays --seed 1 --budget 200 --port-dir port
```

### Run the parity gate

```sh
{{plugin}} gate --pair "typescript->go" --unit addDays --trace traces/addDays.trace.jsonl --port-dir port
```

When `{{plugin}} gate` exits with any code other than 0, stop, do not claim the port is done, and report the Parity_Report path it prints and each divergence.

The same steps are available as MCP tools of the `{{mcpServer}}` server and as Skills invoked with `$<name>`.
<!-- {{plugin}}:parity:end -->
