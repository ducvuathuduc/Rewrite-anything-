package port

import (
	"math"
	"time"
)

// IsValid reports whether date is a valid Date or a finite number within
// the JavaScript Date time-value range. A nil value or the zero time is
// treated as an invalid Date.
func IsValid(date interface{}) bool {
	var ms int64
	switch d := date.(type) {
	case nil:
		return false
	case float64:
		if math.IsNaN(d) || math.IsInf(d, 0) {
			return false
		}
		if d < -8640000000000000 || d > 8640000000000000 {
			return false
		}
		return true
	case time.Time:
		if d.IsZero() {
			return false
		}
		ms = d.UnixMilli()
	default:
		return false
	}
	return ms >= -8640000000000000 && ms <= 8640000000000000
}
