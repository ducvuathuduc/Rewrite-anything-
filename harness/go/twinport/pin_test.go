package twinport

import (
	"errors"
	"testing"
	"time"
)

func seedPtr(v int64) *int64 { return &v }

func TestApplyPinsClockZoneLocaleAndSeed(t *testing.T) {
	env := Env{Instant: "2026-03-01T05:30:00.000Z", Zone: "Asia/Ho_Chi_Minh", Locale: "vi-vn", Seed: seedPtr(42)}
	p, err := Apply(env)
	if err != nil {
		t.Fatal(err)
	}
	now := p.Now()
	if got := now.UTC().Format(instantLayout); got != env.Instant {
		t.Errorf("Now() = %s, want %s", got, env.Instant)
	}
	if now.Hour() != 12 {
		t.Errorf("local hour = %d, want 12 (UTC+7)", now.Hour())
	}
	if _, off := now.Zone(); off != 7*3600 {
		t.Errorf("offset = %d, want 25200", off)
	}
	if time.Local != p.Location || time.Unix(0, 0).Location().String() != "Asia/Ho_Chi_Minh" {
		t.Errorf("time.Local not pinned: %v", time.Local)
	}
	if p.Locale != "vi-VN" {
		t.Errorf("locale = %q, want vi-VN", p.Locale)
	}
	if p.Now() != now {
		t.Error("Now() moved between reads")
	}

	first := []uint64{p.Rand.Uint64(), p.Rand.Uint64(), p.Rand.Uint64()}
	again, err := Apply(env)
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range first {
		if got := again.Rand.Uint64(); got != want {
			t.Errorf("reapplied draw %d = %d, want %d", i, got, want)
		}
	}
	other, _ := Apply(Env{Seed: seedPtr(43)})
	if other.Rand.Uint64() == first[0] {
		t.Error("seed 43 gave the same first draw as seed 42")
	}
}

func TestApplyDefaults(t *testing.T) {
	p, err := Apply(Env{})
	if err != nil {
		t.Fatal(err)
	}
	if p.Instant.Format(instantLayout) != DefaultInstant || p.Location.String() != "UTC" ||
		p.Locale != "en-US" || p.Seed != 1 {
		t.Errorf("defaults = %+v", p)
	}
	zero, err := Apply(Env{Seed: seedPtr(0)})
	if err != nil || zero.Seed != 0 {
		t.Errorf("explicit seed 0 = %v, %v", zero, err)
	}
}

func TestApplyRejectsInvalidValuesWithoutChangingState(t *testing.T) {
	if _, err := Apply(Env{Zone: "UTC"}); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		env   Env
		field string
	}{
		{Env{Instant: "2026-01-15T12:00:00Z"}, "instant"},
		{Env{Instant: "2026-02-30T12:00:00.000Z"}, "instant"},
		{Env{Instant: "1969-12-31T23:59:59.999Z"}, "instant"},
		{Env{Zone: "Mars/Olympus"}, "zone"},
		{Env{Zone: "Local"}, "zone"},
		{Env{Locale: "not a tag"}, "locale"},
		{Env{Seed: seedPtr(-1)}, "seed"},
		{Env{Seed: seedPtr(MaxSeed + 1)}, "seed"},
	}
	for _, c := range cases {
		_, err := Apply(c.env)
		var pe *Error
		if !errors.As(err, &pe) || pe.Field != c.field {
			t.Errorf("Apply(%+v) error = %v, want field %s", c.env, err, c.field)
		}
	}
	if time.Local.String() != "UTC" {
		t.Errorf("a rejected env changed time.Local to %v", time.Local)
	}
	if _, err := Apply(Env{Seed: seedPtr(MaxSeed), Instant: "9999-12-31T23:59:59.999Z"}); err != nil {
		t.Errorf("upper bounds rejected: %v", err)
	}
}
