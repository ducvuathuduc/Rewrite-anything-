# Parity_Report: inflection/__init__.py#ordinal

- Verdict: **failed (check: divergence)**
- Reason: 4 Divergences
- Language_Pair: python->typescript
- Numeric policy: exact
- Fuzzer seed: 1
- Trace_File digest: `ba13f1435821a4018c4ca0be6ab0a1e6a3cd312e4d80f2c22170e556557f2392`
- Divergences: 4
- Context: no SIE

## Case counts

| Origin | Recorded | Replayed |
| --- | --- | --- |
| Real_Input | 0 | 0 |
| Generated_Input | 106 | 106 |
| Unrecordable | 0 | 0 |

Replayed: 106. Not replayed: 0. Non-literal test calls skipped: 1. Duplicate Real_Inputs dropped: 0.

## Counts per zone and locale

| Zone | Locale | Real_Input | Generated_Input | Replayed |
| --- | --- | --- | --- | --- |
| UTC | en-US | 0 | 106 | 106 |

## Fuzzer

Seed 1: 10 Edge_Set Cases (0 integer tuples), 100 random Cases, 4 unrepresentable.

## Divergences

### Divergence 1: unrepresentable

- Input: `({"t":"int","v":"-9223372036854775808"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: input
- Source: `no Observation: not sent: args[0] (number) = {"t":"int","v":"-9223372036854775808"} cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991`
- Target: `no Observation: not sent: args[0] (number) = {"t":"int","v":"-9223372036854775808"} cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991`
- Not sent: `args[0]` (number) = `{"t":"int","v":"-9223372036854775808"}` (int) cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991

### Divergence 2: unrepresentable

- Input: `({"t":"int","v":"9223372036854775807"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: input
- Source: `no Observation: not sent: args[0] (number) = {"t":"int","v":"9223372036854775807"} cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991`
- Target: `no Observation: not sent: args[0] (number) = {"t":"int","v":"9223372036854775807"} cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991`
- Not sent: `args[0]` (number) = `{"t":"int","v":"9223372036854775807"}` (int) cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991

### Divergence 3: unrepresentable

- Input: `({"t":"int","v":"9007199254740992"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: input
- Source: `no Observation: not sent: args[0] (number) = {"t":"int","v":"9007199254740992"} cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991`
- Target: `no Observation: not sent: args[0] (number) = {"t":"int","v":"9007199254740992"} cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991`
- Not sent: `args[0]` (number) = `{"t":"int","v":"9007199254740992"}` (int) cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991

### Divergence 4: unrepresentable

- Input: `({"t":"int","v":"9007199254740993"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: input
- Source: `no Observation: not sent: args[0] (number) = {"t":"int","v":"9007199254740993"} cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991`
- Target: `no Observation: not sent: args[0] (number) = {"t":"int","v":"9007199254740993"} cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991`
- Not sent: `args[0]` (number) = `{"t":"int","v":"9007199254740993"}` (int) cannot be represented as target type number/bigint: outside the number/bigint range -9007199254740991 to 9007199254740991
