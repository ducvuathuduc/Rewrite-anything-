package datefns

import (
	"math"
	"time"
)

// IsValid reports whether date is a valid date or a finite timestamp.
// A zero time.Time represents an invalid date.
func IsValid(date any) bool {
	switch value := date.(type) {
	case time.Time:
		return !value.IsZero()
	case float64:
		return !math.IsNaN(value) && !math.IsInf(value, 0)
	case float32:
		return IsValid(float64(value))
	case int:
		return true
	case int8:
		return true
	case int16:
		return true
	case int32:
		return true
	case int64:
		return true
	case uint:
		return true
	case uint8:
		return true
	case uint16:
		return true
	case uint32:
		return true
	case uint64:
		return true
	default:
		return false
	}
}