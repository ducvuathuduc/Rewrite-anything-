// Package twinport is the Go harness preamble: the Pinned_Environment for one
// Case (Requirement 6.3).
//
// Go has no global clock or locale to patch, so the port reads them through seams
// the runner hands it. The runner calls Apply at the start of every Case and passes
// the returned Pinned to the port:
//   - Pinned.Now is the injected clock seam; it always returns the pinned instant in
//     the pinned zone. A Unit that calls time.Now() directly is an unpinnable clock
//     source and is refused upstream (Requirement 6.5).
//   - The zone is loaded with time.LoadLocation (zone data is embedded through
//     time/tzdata, so Windows hosts need no system database), installed as
//     time.Local and written to TZ.
//   - Pinned.Locale is the canonical BCP 47 tag the port formats with.
//   - Pinned.Rand is a *rand.Rand seeded from the pinned seed, new on every Apply,
//     so a Case's Observation does not depend on the Cases that ran before it.
//
// Apply returns an *Error naming the field when a value is invalid or cannot be
// applied (Requirement 6.8). Nothing here writes to stdout.
package twinport

import (
	"fmt"
	"math/rand/v2"
	"os"
	"regexp"
	"strings"
	"time"
	_ "time/tzdata" // embedded IANA zone data for hosts without a zoneinfo database
)

// Requirement 6.2 defaults, used for any field the caller leaves empty or nil.
const (
	DefaultInstant = "2026-01-15T12:00:00.000Z"
	DefaultZone    = "UTC"
	DefaultLocale  = "en-US"
	DefaultSeed    = int64(1)
	MaxSeed        = int64(4_294_967_295)
)

const instantLayout = "2006-01-02T15:04:05.000Z"

var (
	instantRE = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`)
	localeRE  = regexp.MustCompile(`^([A-Za-z]{2,3})(?:-([A-Za-z]{4}))?(?:-([A-Za-z]{2}|\d{3}))?$`)
	minTime   = time.Date(1970, 1, 1, 0, 0, 0, 0, time.UTC)
	maxTime   = time.Date(9999, 12, 31, 23, 59, 59, 999_000_000, time.UTC)
)

// Env is the Pinned_Environment of one Case as the harness protocol carries it.
type Env struct {
	Instant string `json:"instant,omitempty"`
	Zone    string `json:"zone,omitempty"`
	Locale  string `json:"locale,omitempty"`
	Seed    *int64 `json:"seed,omitempty"`
}

// Pinned is the applied environment handed to the port for one Case.
type Pinned struct {
	Instant  time.Time      // the pinned instant, in UTC
	Location *time.Location // the pinned zone
	Locale   string         // canonical BCP 47 tag, e.g. "vi-VN"
	Seed     int64
	Rand     *rand.Rand       // seeded random source, fresh per Apply
	Now      func() time.Time // the injected clock seam
}

// Error reports a rejected Pinned_Environment field.
type Error struct {
	Field string
	Value string
	Why   string
}

func (e *Error) Error() string {
	return fmt.Sprintf("Pinned_Environment %s %q rejected: %s", e.Field, e.Value, e.Why)
}

// NewRand returns the random source for a seed. The PCG stream is fixed, so the
// same seed gives the same sequence on every platform and Go release.
func NewRand(seed int64) *rand.Rand {
	return rand.New(rand.NewPCG(uint64(seed), 0x7477696e706f7274)) // "twinport"
}

func parseInstant(s string) (time.Time, error) {
	if !instantRE.MatchString(s) {
		return time.Time{}, &Error{"instant", s, "expected ISO 8601 UTC with milliseconds, e.g. 2026-01-15T12:00:00.000Z"}
	}
	t, err := time.Parse(instantLayout, s)
	if err != nil || t.Format(instantLayout) != s {
		return time.Time{}, &Error{"instant", s, "not a real calendar instant"}
	}
	if t.Before(minTime) || t.After(maxTime) {
		return time.Time{}, &Error{"instant", s, "outside 1970-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z"}
	}
	return t.UTC(), nil
}

func loadZone(zone string) (*time.Location, error) {
	// LoadLocation treats "" as UTC and "Local" as the host zone; neither is a pin.
	if zone == "" || zone == "Local" {
		return nil, &Error{"zone", zone, "expected an IANA zone name"}
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return nil, &Error{"zone", zone, "unknown IANA zone"}
	}
	return loc, nil
}

// CanonicalLocale validates a BCP 47 language[-Script][-REGION] tag and returns it
// in canonical case ("vi-vn" becomes "vi-VN").
func CanonicalLocale(tag string) (string, error) {
	m := localeRE.FindStringSubmatch(tag)
	if m == nil {
		return "", &Error{"locale", tag, "expected a BCP 47 language[-Script][-REGION] tag, e.g. vi-VN"}
	}
	parts := []string{strings.ToLower(m[1])}
	if m[2] != "" {
		parts = append(parts, strings.ToUpper(m[2][:1])+strings.ToLower(m[2][1:]))
	}
	if m[3] != "" {
		parts = append(parts, strings.ToUpper(m[3]))
	}
	return strings.Join(parts, "-"), nil
}

// Apply validates env, then pins it for one Case. Call it at the start of every
// Case. Empty fields take the Requirement 6.2 defaults. A rejected env changes
// nothing.
func Apply(env Env) (*Pinned, error) {
	instant, zone, tag, seed := env.Instant, env.Zone, env.Locale, DefaultSeed
	if instant == "" {
		instant = DefaultInstant
	}
	if zone == "" {
		zone = DefaultZone
	}
	if tag == "" {
		tag = DefaultLocale
	}
	if env.Seed != nil {
		seed = *env.Seed
	}

	at, err := parseInstant(instant)
	if err != nil {
		return nil, err
	}
	loc, err := loadZone(zone)
	if err != nil {
		return nil, err
	}
	locale, err := CanonicalLocale(tag)
	if err != nil {
		return nil, err
	}
	if seed < 0 || seed > MaxSeed {
		return nil, &Error{"seed", fmt.Sprint(seed), "expected an integer from 0 to 4294967295"}
	}

	if err := os.Setenv("TZ", zone); err != nil {
		return nil, &Error{"zone", zone, "cannot set TZ: " + err.Error()}
	}
	time.Local = loc
	local := at.In(loc)
	return &Pinned{
		Instant:  at,
		Location: loc,
		Locale:   locale,
		Seed:     seed,
		Rand:     NewRand(seed),
		Now:      func() time.Time { return local },
	}, nil
}
