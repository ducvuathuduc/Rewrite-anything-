package port

import (
	"math"
	"time"
)

// IsValid reports whether date is a valid Date or a finite number within
// the range supported by a JavaScript Date.
func IsValid(date interface{}) bool {
	switch d := date.(type) {
	case nil:
		return false
	case float64:
		return !math.IsNaN(d) && !math.IsInf(d, 0) && math.Abs(d) <= 8640000000000000
	case time.Time:
		return !d.IsZero()
	default:
		return false
	}
}
