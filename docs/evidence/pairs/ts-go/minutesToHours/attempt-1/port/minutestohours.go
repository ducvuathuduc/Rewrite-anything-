package port

import "math"

func MinutesToHours(minutes float64) float64 {
	return math.Trunc(minutes / 60)
}
