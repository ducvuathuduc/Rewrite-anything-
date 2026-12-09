package port

import (
	"math"
	"strconv"
	"strings"
	"time"
)

// IsLeapYear reports whether the supplied date falls in a leap year.
func IsLeapYear(date any) bool {
	var t time.Time
	switch d := date.(type) {
	case time.Time:
		t = d
	case float64:
		if math.IsNaN(d) || math.IsInf(d, 0) {
			return false
		}
		sec := int64(math.Floor(d / 1000))
		nsec := int64(d-float64(sec)*1000) * int64(time.Millisecond)
		t = time.Unix(sec, nsec)
	case string:
		var ok bool
		t, ok = parseDate(d)
		if !ok {
			return false
		}
	default:
		return false
	}
	y := t.Year()
	return y%400 == 0 || (y%4 == 0 && y%100 != 0)
}

func parseDate(s string) (time.Time, bool) {
	layouts := []string{
		time.RFC3339Nano,
		"2006-01-02T15:04:05.999999999",
		"2006-01-02T15:04:05",
		"2006-01-02 15:04:05.999999999 -0700 MST",
		"2006-01-02 15:04:05.999999999",
		"2006-01-02 15:04:05",
		"2006-01-02",
		"January 2, 2006",
		"Jan 2, 2006",
		"January 2, 2006 15:04:05",
		"Jan 2, 2006 15:04:05",
		"Mon, 02 Jan 2006 15:04:05 -0700",
		"Mon, 02 Jan 2006 15:04:05 GMT",
		"02 Jan 2006 15:04:05 -0700",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, strings.TrimSpace(s)); err == nil {
			return t, true
		}
	}
	// JavaScript accepts a bare year and a numeric month-name date.
	if y, err := strconv.Atoi(strings.TrimSpace(s)); err == nil && len(strings.TrimSpace(s)) == 4 {
		return time.Date(y, 1, 1, 0, 0, 0, 0, time.UTC), true
	}
	return time.Time{}, false
}
