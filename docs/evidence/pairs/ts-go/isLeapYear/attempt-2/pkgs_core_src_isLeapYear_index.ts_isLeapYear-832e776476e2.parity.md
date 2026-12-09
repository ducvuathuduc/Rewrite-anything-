# Parity_Report: pkgs/core/src/isLeapYear/index.ts#isLeapYear

- Verdict: **parity**
- Reason: 128 Case runs replayed with zero Divergences
- Language_Pair: typescript->go
- Numeric policy: exact
- Fuzzer seed: 1
- Trace_File digest: `e1419c452edd19043dc4b89cd16b0cd8aaa2de3e01a5ee96774a901b0b30a13b`
- Divergences: 0
- Context: SIE

## Case counts

| Origin | Recorded | Replayed |
| --- | --- | --- |
| Real_Input | 0 | 0 |
| Generated_Input | 128 | 128 |
| Unrecordable | 0 | 0 |

Replayed: 128. Not replayed: 0. Non-literal test calls skipped: 9. Duplicate Real_Inputs dropped: 0.

## Counts per zone and locale

| Zone | Locale | Real_Input | Generated_Input | Replayed |
| --- | --- | --- | --- | --- |
| UTC | en-US | 0 | 128 | 128 |

## Fuzzer

Seed 1: 28 Edge_Set Cases (0 integer tuples), 100 random Cases, 0 unrepresentable.

## Divergences

None.
