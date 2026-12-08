// Package brokenport does not compile: tests/adapters/go-adapter.test.ts (task 12.3).
package brokenport

// Add returns a string where int64 is declared.
func Add(a, b int64) int64 { return "sum" }
