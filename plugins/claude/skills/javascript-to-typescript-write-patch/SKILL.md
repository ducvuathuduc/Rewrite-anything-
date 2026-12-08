---
name: javascript-to-typescript-write-patch
description: Write the patch artifact for a JavaScript to TypeScript port with Twinport. Produces one patch and pull-request body for a unit only after the parity gate returns parity. Use when a TypeScript port of a JavaScript unit is ready to land.
---

# Write the patch artifact for a TypeScript port

Invoke with `/twinport:javascript-to-typescript-write-patch` in Claude Code. This Skill writes a patch file, so it starts and ends at the parity gate.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `javascript->typescript`. If it does not, stop and report the pairs it lists.
2. Call the `gate` tool with `{"pair": "javascript->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.
   `<unit>` is the unit name, `<trace>` the trace file path and `<port dir>` the port directory.
3. If the verdict is not `parity`, stop. Write no patch. Report the verdict and the parity report path.
4. Call the `parity_report` tool with `{"reportPath": "<report>"}`. `<report>` is the parity report path from step 2.
5. Call the `audit_verify` tool with `{"auditPath": "<audit>"}`. Stop if the chain is broken.
6. Write one patch with the port files only. Write no change to the source unit or the trace file.
7. Write the pull-request body. Include the case counts by origin, the fuzzer seed, the divergence count `0`, the verdict `parity` and the trace digest.
8. If the run configuration declares a float tolerance, add the tolerance and its reason to the body.
9. Call the `evidence_check` tool with `{}`. Report each problem it lists.
10. Call the `gate` tool again with the same arguments as step 2.

## Rules

- Write exactly one patch per unit.
- Never commit, push or open the pull request yourself. Hand the patch path to the user.

## Definition of done

Run the parity gate after your last file change. Call the `gate` tool with `pair`, `unit`, `tracePath` and `portDir`.
Report the task done only when the `gate` result has verdict `parity`.
At any other verdict, report each divergence from the parity report, give the parity report path, and stop.
Take the verdict from the `gate` tool result only, never from your own reading of the code.
