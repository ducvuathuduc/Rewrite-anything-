---
title: Language pairs
summary: Select a language pair and review its verified toolchains, type maps, error maps and known gaps.
---

# Language pairs

Each pair below has a type map, an error map and live ports from public repositories. The [pairs evidence](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/README.md) lists every unit with its repository, commit and gate result.

## End-to-end evidence

| Language pair | Priority | Verified end to end |
| --- | --- | --- |
| [TypeScript to Go](#typescript-to-go) | P0 | Yes |
| [Python to Go](#python-to-go) | P0 | Yes |
| [JavaScript to TypeScript](#javascript-to-typescript) | P0 | Yes |
| [Python to TypeScript](#python-to-typescript) | P0 | Yes |
| Python to C# | P1 | No, deferred |
| Python to Rust | P1 | No, deferred |

A shipped pair is labelled experimental when fewer than three distinct units reach parity on it.

## Live port results

The parity gate passed 13<!--@live-pairs-total-parity--> of 14<!--@live-pairs-total-attempted--> public units. Each unit counts once, with its final recorded gate verdict.

| Language pair | Attempted | At parity | Failed | Refused |
| --- | --- | --- | --- | --- |
| TypeScript to Go | 4<!--@live-pairs-ts-go-attempted--> | 4<!--@live-pairs-ts-go-parity--> | 0<!--@live-pairs-ts-go-failed--> | 0<!--@live-pairs-ts-go-refused--> |
| Python to Go | 3<!--@live-pairs-py-go-attempted--> | 3<!--@live-pairs-py-go-parity--> | 0<!--@live-pairs-py-go-failed--> | 0<!--@live-pairs-py-go-refused--> |
| JavaScript to TypeScript | 3<!--@live-pairs-js-ts-attempted--> | 3<!--@live-pairs-js-ts-parity--> | 0<!--@live-pairs-js-ts-failed--> | 0<!--@live-pairs-js-ts-refused--> |
| Python to TypeScript | 4<!--@live-pairs-py-ts-attempted--> | 3<!--@live-pairs-py-ts-parity--> | 1<!--@live-pairs-py-ts-failed--> | 0<!--@live-pairs-py-ts-refused--> |

On Python to TypeScript, `ordinal` failed on integer edge cases. The [pair's known gaps](#python-to-typescript) explain the divergences and the build failure.

The held-out benchmark uses a separate [task set](../benchmark/).

## TypeScript to Go

Toolchains used in evidence runs are Node.js `v22.23.5` and Go `go version go1.27.4 windows/amd64`.

### Type map

| Canonical value | Source | Target |
| --- | --- | --- |
| `null` | `null` | `nil` |
| `undefined` | `undefined` | unsupported |
| `bool` | `boolean` | `bool` |
| `int` | `bigint` | `int64` (`-9223372036854775808` to `9223372036854775807`) |
| `float` | `number` | `float64` |
| `decimal` | unsupported | `shopspring/decimal or string` |
| `str` | `string` | `string` |
| `bytes` | `Uint8Array` | `[]byte` |
| `datetime` | `Date` | `time.Time` |
| `list` | `T[]` | `[]T` |
| `set` | `Set<T>` | `map[T]struct{}` |
| `map` | `Map<K, V>` | `map[K]V` |

### Error map

| Source | Target |
| --- | --- |
| `RangeError` | `panic ErrRange` |
| `TypeError` | `panic ErrType` |
| `Error` | `error` |
| `timeout` | `timeout` |

### Known gaps

The table marks source decimals and target `undefined` as unsupported. The trace format has no representation for an invalid JavaScript date.

The first `isLeapYear` port diverged, and the second attempt reached parity. The current `isValid` port reaches parity; an older `isValid` port failed replay.

[isLeapYear run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/ts-go/isLeapYear/README.md) and [isValid run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/ts-go/isValid/README.md).

## Python to Go

Toolchains used in evidence runs are Python `Python 3.15.2` and Go `go version go1.27.4 windows/amd64`.

### Type map

| Canonical value | Source | Target |
| --- | --- | --- |
| `null` | `None` | `nil` |
| `undefined` | unsupported | unsupported |
| `bool` | `bool` | `bool` |
| `int` | `int` | `int64` (`-9223372036854775808` to `9223372036854775807`) |
| `float` | `float` | `float64` |
| `decimal` | `decimal.Decimal` | `string` |
| `str` | `str` | `string` |
| `bytes` | `bytes` | `[]byte` |
| `datetime` | `datetime.datetime` | `time.Time` |
| `list` | `list[T]` | `[]T` |
| `set` | `set[T]` | `map[T]struct{}` |
| `map` | `dict[K, V]` | `map[K]V` |

### Error map

| Source | Target |
| --- | --- |
| `ValueError` | `ErrValue` |
| `TypeError` | `ErrType` |
| `KeyError` | `ErrKey` |
| `ZeroDivisionError` | `panic ErrDivByZero` |
| `timeout` | `timeout` |

### Known gaps

The table marks `undefined` as unsupported on both sides.

No unit failed or was refused in the final evidence. SIE extraction errors stopped earlier `ordinal` and `ordinalize` attempts before they reached the gate.

[ordinal run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/py-go/ordinal/README.md) and [ordinalize run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/py-go/ordinalize/README.md).

## JavaScript to TypeScript

Toolchains used in evidence runs are Node.js `v22.23.5` on both sides and TypeScript `Version 5.9.3`.

### Type map

| Canonical value | Source | Target |
| --- | --- | --- |
| `null` | `null` | `null` |
| `undefined` | `undefined` | `undefined` |
| `bool` | `boolean` | `boolean` |
| `int` | `bigint` | `number/bigint` (`-9007199254740991` to `9007199254740991`) |
| `float` | `number` | `number` |
| `decimal` | unsupported | `string` |
| `str` | `string` | `string` |
| `bytes` | `Uint8Array` | `Uint8Array` |
| `datetime` | `Date` | `Date (+ zone)` |
| `list` | `T[]` | `T[]` |
| `set` | `Set<T>` | `Set<T>` |
| `map` | `Map<K, V>` | `Map<K, V>` |

### Error map

| Source | Target |
| --- | --- |
| `RangeError` | `RangeError` |
| `TypeError` | `TypeError` |
| `Error` | `Error` |
| `timeout` | `timeout` |

### Known gaps

The table marks source decimals as unsupported.

No unit failed or was refused.

[escapeHtml run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/js-ts/escapeHtml/README.md), [parse run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/js-ts/parse/README.md) and [escapeStringRegexp run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/js-ts/escapeStringRegexp/README.md).

## Python to TypeScript

Toolchains used in evidence runs are Python `Python 3.15.2`, Node.js `v22.23.5` and TypeScript `Version 5.9.3`.

### Type map

| Canonical value | Source | Target |
| --- | --- | --- |
| `null` | `None` | `null` |
| `undefined` | unsupported | unsupported |
| `bool` | `bool` | `boolean` |
| `int` | `int` | `number/bigint` (`-9007199254740991` to `9007199254740991`) |
| `float` | `float` | `number` |
| `decimal` | `decimal.Decimal` | `string` |
| `str` | `str` | `string` |
| `bytes` | `bytes` | `Uint8Array` |
| `datetime` | `datetime.datetime` | `Date (+ zone)` |
| `list` | `list[T]` | `T[]` |
| `set` | `set[T]` | `Set<T>` |
| `map` | `dict[K, V]` | `Map<K, V>` |

### Error map

| Source | Target |
| --- | --- |
| `ValueError` | `RangeError` |
| `TypeError` | `TypeError` |
| `KeyError` | `KeyError` |
| `ZeroDivisionError` | `RangeError` |
| `timeout` | `timeout` |

### Known gaps

The table marks `undefined` as unsupported on both sides. Integer edge cases outside the configured target range count as divergences.

The `ordinal` port failed on integer inputs the target cannot represent, and its retry failed the target build. No unit was refused.

[ordinal run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/py-ts/ordinal/README.md) and [humanize run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/py-ts/humanize/README.md).
