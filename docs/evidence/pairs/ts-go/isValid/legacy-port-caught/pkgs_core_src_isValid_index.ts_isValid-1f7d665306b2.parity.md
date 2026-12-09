# Parity_Report: pkgs/core/src/isValid/index.ts#isValid

- Verdict: **failed (check: divergence)**
- Reason: 10 Divergences
- Language_Pair: typescript->go
- Numeric policy: exact
- Fuzzer seed: 1
- Trace_File digest: `cbaa5cabe60e9b19b63d119541d9da5e1c46c87b84c1c4d697c13514f59a7ae5`
- Divergences: 10
- Context: no SIE

## Case counts

| Origin | Recorded | Replayed |
| --- | --- | --- |
| Real_Input | 4 | 4 |
| Generated_Input | 114 | 114 |
| Unrecordable | 0 | 0 |

Replayed: 118. Not replayed: 0. Non-literal test calls skipped: 0. Duplicate Real_Inputs dropped: 0.

## Counts per zone and locale

| Zone | Locale | Real_Input | Generated_Input | Replayed |
| --- | --- | --- | --- | --- |
| UTC | en-US | 4 | 114 | 118 |

## Fuzzer

Seed 1: 14 Edge_Set Cases (0 integer tuples), 100 random Cases, 0 unrepresentable.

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

- Input: `({"t":"float","v":"1.5463924896349972e236"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 7: value

- Input: `({"t":"float","v":"1.3353840630150638e250"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 8: value

- Input: `({"t":"float","v":"-3.759388290763052e98"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 9: value

- Input: `({"t":"float","v":"7.084096660258053e102"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`

### Divergence 10: value

- Input: `({"t":"float","v":"-1.2297705726988214e101"})`
- Origin: Generated_Input
- Zone / locale: UTC / en-US
- Fields that differ: value
- Source: `return {"t":"bool","v":false}`
- Target: `return {"t":"bool","v":true}`
- At `value`: source bool `{"t":"bool","v":false}`, target bool `{"t":"bool","v":true}`
