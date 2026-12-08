# Twinport parity workflow

Copy the block below into the repository's `AGENTS.md` so Codex follows the parity workflow.

<!-- twinport:parity:start -->
A port lands only when the Twinport parity gate returns verdict `parity`.

### Plan the module

```sh
twinport plan --pair "typescript->go" --repo .
```

### Record the source behavior

```sh
twinport record --pair "typescript->go" --unit addDays --config twinport.config.json --approve
```

### Port one unit

```sh
twinport port --pair "typescript->go" --unit addDays --port-dir port --approve
```

### Replay the trace against the port

```sh
twinport replay --pair "typescript->go" --unit addDays --trace traces/addDays.trace.jsonl --port-dir port --approve
```

### Fuzz the unit

```sh
twinport fuzz --pair "typescript->go" --unit addDays --seed 1 --budget 200 --port-dir port --approve
```

### Run the parity gate

```sh
twinport gate --pair "typescript->go" --unit addDays --trace traces/addDays.trace.jsonl --port-dir port --approve
```

When `twinport gate` exits with any code other than 0, stop, do not claim the port is done, and report the Parity_Report path it prints and each divergence.

The same steps are available as MCP tools of the `twinport` server and as Skills invoked with `$<name>`.
<!-- twinport:parity:end -->
