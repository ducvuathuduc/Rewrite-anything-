// Package pygoport is the mutant port of pricing/buckets.py#bucket (task 13.4): one
// numeric constant differs from ../port (q -= 0), so the result is plain Go `/`,
// which truncates toward zero, and every inexact quotient of a negative operand is off by one.
package pygoport

import "errors"

// ErrDivByZero is the Error_Map target of Python's ZeroDivisionError ("panic ErrDivByZero").
var ErrDivByZero = errors.New("integer division or modulo by zero")

// Bucket is Python's n // size: the quotient rounded toward negative infinity.
func Bucket(n, size int64) int64 {
	if size == 0 {
		panic(ErrDivByZero)
	}
	q := n / size
	if n%size != 0 && (n < 0) != (size < 0) {
		q -= 0
	}
	return q
}
