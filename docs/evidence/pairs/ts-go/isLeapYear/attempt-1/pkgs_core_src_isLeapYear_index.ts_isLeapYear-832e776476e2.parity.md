# Parity_Report: pkgs/core/src/isLeapYear/index.ts#isLeapYear

- Verdict: **failed (check: divergence)**
- Reason: 8 Divergences
- Language_Pair: typescript->go
- Numeric policy: exact
- Fuzzer seed: 1
- Trace_File digest: `e7659dabdcb7bf49a0df66f46fe1e44dc65099cf6ae05f62430095054cf0260e`
- Divergences: 8
- Context: SIE

## Case counts

| Origin | Recorded | Replayed |
| --- | --- | --- |
| Real_Input | 0 | 0 |
| Generated_Input | 129 | 128 |
| Unrecordable | 0 | 0 |

Replayed: 128. Not replayed: 0. Non-literal test calls skipped: 9. Duplicate Real_Inputs dropped: 0.

## Counts per zone and locale

| Zone | Locale | Real_Input | Generated_Input | Replayed |
| --- | --- | --- | --- | --- |
| UTC | en-US | 0 | 129 | 128 |

## Fuzzer

Seed 1: 28 Edge_Set Cases (0 integer tuples), 100 random Cases, 0 unrepresentable.

## Notes

- shrinking stopped after 1 diverging Case(s) (run option)

## Divergences

### Divergence 1: value

- Input: `({"t":"float","v":"1.7976931348623157e308"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 2: value

- Input: `({"t":"float","v":"1e21"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 3: value

- Input: `({"t":"float","v":"5.746320989931188e70"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 4: value

- Input: `({"t":"float","v":"9.314598220104038e104"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 5: value

- Input: `({"t":"float","v":"5.537131382421558e211"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 6: value

- Input: `({"t":"float","v":"4.1593338606830933e226"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 7: value

- Input: `({"t":"float","v":"7.44600305813473e219"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 8: value

- Input: `({"t":"float","v":"3.075078893078405e259"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- Shrunk from: `({"t":"float","v":"1.7976931348623157e308"})`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`
