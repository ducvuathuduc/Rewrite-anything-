# Parity_Report: inflection/__init__.py#ordinal

- Verdict: **failed (check: build)**
- Reason: the target build exited with code 2
- Language_Pair: python->typescript
- Numeric policy: exact
- Fuzzer seed: 1
- Trace_File digest: `ba13f1435821a4018c4ca0be6ab0a1e6a3cd312e4d80f2c22170e556557f2392`
- Divergences: 0
- Context: no SIE

## Case counts

| Origin | Recorded | Replayed |
| --- | --- | --- |
| Real_Input | 0 | 0 |
| Generated_Input | 106 | 0 |
| Unrecordable | 0 | 0 |

Replayed: 0. Not replayed: 0. Non-literal test calls skipped: 1. Duplicate Real_Inputs dropped: 0.

## Counts per zone and locale

| Zone | Locale | Real_Input | Generated_Input | Replayed |
| --- | --- | --- | --- | --- |
| UTC | en-US | 0 | 106 | 0 |

## Fuzzer

Seed 1: 10 Edge_Set Cases (0 integer tuples), 100 random Cases, 4 unrepresentable.

## Build

Exit code 2. Last lines of output:

```text
inflection/__init__.ts(20,29): error TS2339: Property 'trim' does not exist on type 'never'.
```

## Divergences

None.
