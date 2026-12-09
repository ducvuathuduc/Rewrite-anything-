package port

import "strings"

// Dasherize replaces underscores with dashes in the string.
func Dasherize(word string) string {
	return strings.ReplaceAll(word, "_", "-")
}
