package port

import "math"

func HoursToMinutes(hours float64) float64 {
	return math.Trunc(hours * 60)
}
