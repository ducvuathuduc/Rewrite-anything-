// Package protounit holds the fixture Unit for tests/harness/protocol.test.ts
// (task 4.5): it reports what it sees of the clock, zone, locale and random
// source through the seams the runner's PinHook sets.
package protounit

import (
	"encoding/json"
	"math/rand/v2"
	"os"
	"time"

	"twinport/harness/twinport"
)

// Seams the PinHook sets from the *twinport.Pinned of the Case.
var (
	Now    = time.Now
	Locale = ""
	Rand   *rand.Rand
	Seed   int64
)

// Observe returns the pinned values as one JSON string.
func Observe() string {
	now := Now()
	_, offset := now.Zone()
	out, _ := json.Marshal(map[string]any{
		"nowMs":       now.UnixMilli(),
		"localHour":   now.Hour(),
		"zone":        time.Local.String(),
		"tz":          os.Getenv("TZ"),
		"offsetMin":   offset / 60,
		"locale":      Locale,
		"random":      Rand.Float64(),
		"freshRandom": twinport.NewRand(Seed).Float64(),
	})
	return string(out)
}
