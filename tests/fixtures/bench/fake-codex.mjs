#!/usr/bin/env node
/**
 * Fake `codex exec --json` for tests/bench/codex-driver.test.ts (task 23.2).
 *
 * Reads the prompt from stdin and writes a JSONL event stream shaped like
 * codex-cli 0.172.0's (`thread.started`, `turn.started`, `item.completed`,
 * `turn.completed` with `usage`). The prompt selects the behaviour:
 *
 *   MODE:ok        normal run with usage (default)
 *   MODE:model     also emits an event carrying a model name
 *   MODE:no-usage  `turn.completed` without `usage`
 *   MODE:two-turns two `turn.completed` events
 *   MODE:exit3     normal stream, then exit code 3
 *   MODE:hang      starts a grandchild that holds the pipes, then never exits
 *   MODE:leak      echoes `KEY=<value>` from the prompt into the stream,
 *                  stderr and an Authorization header (fake keys only)
 *
 * The first item reports the argv and the environment variable NAMES it got
 * (never values) plus CODEX_HOME, so tests can check flags and the allowlist.
 */
import { spawn } from "node:child_process";

const emit = (ev) => process.stdout.write(JSON.stringify(ev) + "\n");

let prompt = "";
process.stdin.setEncoding("utf-8");
process.stdin.on("data", (d) => (prompt += d));
process.stdin.on("end", run);

function run() {
  const mode = (prompt.match(/MODE:([a-z0-9-]+)/) ?? [, "ok"])[1];
  const key = (prompt.match(/KEY=(\S+)/) ?? [, ""])[1];

  emit({ type: "thread.started", thread_id: "0199fake-0000-7000-8000-000000000001" });
  emit({ type: "turn.started" });
  emit({
    type: "item.completed",
    item: {
      id: "item_0",
      type: "fake_probe",
      argv: process.argv.slice(2),
      cwd: process.cwd(),
      env_names: Object.keys(process.env).sort(),
      codex_home: process.env.CODEX_HOME ?? null,
      prompt,
    },
  });
  if (mode === "model") emit({ type: "session.configured", model: "gpt-6.2-sol-2026-11-30" });
  emit({ type: "item.completed", item: { id: "item_1", type: "reasoning", text: "**Planning the port**" } });
  emit({
    type: "item.completed",
    item: { id: "item_2", type: "command_execution", command: "go build ./...", aggregated_output: "", exit_code: 0, status: "completed" },
  });

  if (mode === "leak") {
    emit({ type: "item.completed", item: { id: "item_3", type: "agent_message", text: `found key ${key} in config` } });
    emit({ type: "item.completed", item: { id: "item_4", type: "command_execution", aggregated_output: `{"api_key":"${key}"}` } });
    process.stderr.write(`request headers: Authorization: Bearer ${key}\n`);
    process.stderr.write(`x-api-key: ${key}\n`);
  } else {
    emit({ type: "item.completed", item: { id: "item_3", type: "agent_message", text: "Ported the function; go build and go test pass." } });
  }

  const usage = { input_tokens: 12345, cached_input_tokens: 2048, cache_write_input_tokens: 512, output_tokens: 678, reasoning_output_tokens: 90 };
  if (mode === "no-usage") emit({ type: "turn.completed" });
  else if (mode === "two-turns") {
    emit({ type: "turn.completed", usage });
    emit({ type: "turn.started" });
    emit({ type: "turn.completed", usage: { input_tokens: 5, cached_input_tokens: 0, output_tokens: 7, reasoning_output_tokens: 1 } });
  } else if (mode !== "hang") emit({ type: "turn.completed", usage });

  if (mode === "hang") {
    const gc = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
    emit({ type: "fake.grandchild", pid: gc.pid });
    setInterval(() => {}, 1000);
    return;
  }
  if (mode === "exit3") process.exitCode = 3;
}
