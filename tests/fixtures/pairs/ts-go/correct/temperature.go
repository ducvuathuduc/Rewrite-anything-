// Package tsgoport is the correct Go port of source/src/temperature.ts (task 13.3).
package tsgoport

// ToFahrenheit is the Unit "toFahrenheit" of the source.
func ToFahrenheit(celsius float64) float64 { return celsius*9/5 + 32 }
