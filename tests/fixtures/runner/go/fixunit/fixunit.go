// Package fixunit holds fixture Units for tests/harness/runner.test.ts (task 4.4).
package fixunit

import (
	"errors"
	"fmt"
	"time"
)

var (
	ErrRange = errors.New("out of range")
	ErrValue = errors.New("bad value")
)

// Now is the clock seam the runner's PinHook sets.
var Now = time.Now

func Add(a, b int64) int64 { return a + b }

func Half(x float64) float64 { return x / 2 }

func Fail(msg string) (string, error) { return "", fmt.Errorf("fail: %s: %w", msg, ErrValue) }

func Boom(n int64) int64 {
	if n < 0 {
		panic(ErrRange)
	}
	return n
}

func Shout(s string) string {
	fmt.Println("hi", s)
	return s + "!"
}

func Push(xs []int64) int {
	xs[0] = 99
	return len(xs)
}

func Stamp() int64 { return Now().UnixMilli() }

func Keys(m map[string]int64) map[string]struct{} {
	out := map[string]struct{}{}
	for k := range m {
		out[k] = struct{}{}
	}
	return out
}

func Small(x int8) int8 { return x }
