package port

import "strconv"

func Ordinalize(number int64) string {
	n := uint64(number)
	if number < 0 {
		n = uint64(-(number + 1)) + 1
	}

	suffix := "th"
	if n%100 != 11 && n%100 != 12 && n%100 != 13 {
		switch n % 10 {
		case 1:
			suffix = "st"
		case 2:
			suffix = "nd"
		case 3:
			suffix = "rd"
		}
	}

	return strconv.FormatInt(number, 10) + suffix
}
