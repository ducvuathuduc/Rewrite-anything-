package port

func Ordinal(number int64) string {
	n := uint64(number)
	if number < 0 {
		n = -n
	}
	if n%100 == 11 || n%100 == 12 || n%100 == 13 {
		return "th"
	}
	switch n % 10 {
	case 1:
		return "st"
	case 2:
		return "nd"
	case 3:
		return "rd"
	default:
		return "th"
	}
}
