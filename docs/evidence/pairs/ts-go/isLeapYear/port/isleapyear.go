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
		if math.IsNaN(d) || math.IsInf(d, 0) || math.Abs(d) > 8.64e15 {
			return false
		}
		sec := int64(d / 1000)
		nsec := int64((d - float64(sec)*1000) * 1e6)
		t = time.Unix(sec, nsec)
	case string:
		parsed, ok := parseDate(d)
		if !ok {
			return false
		}
		t = parsed
	case nil:
		return false
	default:
		return false
	}
	year := t.Year()
	return year%400 == 0 || (year%4 == 0 && year%100 != 0)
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
		"01/02/2006",
		"1/2/2006",
		"January 2, 2006",
		"Jan 2, 2006",
		"2 January 2006",
		"2 Jan 2006",
		"Mon, 02 Jan 2006 15:04:05 -0700",
		time.RFC1123Z,
		time.RFC1123,
		time.RFC822Z,
		time.RFC822,
		time.ANSIC,
		time.UnixDate,
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, strings.TrimSpace(s)); err == nil {
			return t, true
		}
	}
	// JavaScript also accepts a numeric year string.
	if y, err := strconv.Atoi(strings.TrimSpace(s)); err == nil {
		return time.Date(y, 0, 1, 0, 0, 0, 0, time.UTC), true
	}
	return time.Time{}, false
}
