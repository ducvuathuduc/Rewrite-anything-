// Package tsgoport is the mutant Go port of source/src/temperature.ts (task 13.3):
// the constant 32 is changed to 31, so every finite input diverges.
package tsgoport

// ToFahrenheit is the Unit "toFahrenheit" of the source, with one changed constant.
func ToFahrenheit(celsius float64) float64 { return celsius*9/5 + 31 }
