// Package tinyport is a tiny Go port for tests/adapters/go-adapter.test.ts (task 12.3).
package tinyport

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

var (
	// ErrDivZero is named by the test pair's Error_Map.
	ErrDivZero = errors.New("division by zero")
	// ErrUnmapped is not in the Error_Map, so it is not a sentinel.
	ErrUnmapped = errors.New("unmapped")
)

// Now is the clock seam the runner's PinHook sets.
var Now = time.Now

// Locale is the locale seam the runner's PinHook sets.
var Locale = "unset"

const note = "func NotAUnit() {}" // a string literal must not count as a function

// Add is the Unit "add" of the source.
func Add(a, b int64) int64 { return a + b }

// Divide returns ErrDivZero for a zero divisor.
func Divide(a, b int64) (int64, error) {
	if b == 0 {
		return 0, fmt.Errorf("divide %d: %w", a, ErrDivZero)
	}
	return a / b, nil
}

// IsValid is reached from the source symbols isValid and is_valid.
func IsValid(ms int64) bool { return ms >= 0 }

// Stamp reads the pinned clock through the seam.
func Stamp() int64 { return Now().UnixMilli() }

// Greet prints and reads the locale seam.
func Greet(name string) string {
	fmt.Println("xin chào", name)
	return strings.ToUpper(name) + "@" + Locale
}

// Sum is variadic: the Case gives the fixed argument and any number of the rest.
func Sum(a int64, rest ...int64) int64 {
	for _, r := range rest {
		a += r
	}
	return a
}

// ScaleOptions is an optional argument of the source.
type ScaleOptions struct{ By int64 }

// Scale takes an optional pointer argument that a one-argument Case leaves nil.
func Scale(a int64, opts *ScaleOptions) int64 {
	if opts == nil {
		return a
	}
	return a * opts.By
}

// Max is generic, so it is not callable without instantiation and is skipped.
func Max[T int64 | float64](a, b T) T {
	if a > b {
		return a
	}
	return b
}

type box struct{ n int64 }

// Times is a method, not a Unit.
func (b box) Times(k int64) int64 { return b.n * k }

func helper() int64 { return box{2}.Times(3) }

var _ = helper
var _ = note
