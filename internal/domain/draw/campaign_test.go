package draw

import (
	"errors"
	"testing"
	"time"
)

func validCampaign() Campaign {
	return Campaign{Name: "测试", Mode: Instant, State: Draft, StartsAt: time.Now().Add(-time.Hour), EndsAt: time.Now().Add(time.Hour), PerUserLimit: 1, MissWeight: 70, Prizes: []Prize{{Name: "礼物", Stock: 100, Weight: 30}}}
}

func TestCampaignLifecycleAndDeadlines(t *testing.T) {
	now := time.Now()
	c := validCampaign()
	if e := c.Transition("publish", now); e != nil {
		t.Fatal(e)
	}
	if e := c.Transition("publish", now); !errors.Is(e, ErrState) {
		t.Fatal("republish accepted")
	}
	if e := c.CanParticipate(c.StartsAt, Instant); e != nil {
		t.Fatal("inclusive start")
	}
	if e := c.CanParticipate(c.EndsAt, Instant); !errors.Is(e, ErrClosed) {
		t.Fatal("end must be exclusive")
	}
	if e := c.Transition("pause", now); e != nil {
		t.Fatal(e)
	}
	if e := c.CanParticipate(now, Instant); !errors.Is(e, ErrClosed) {
		t.Fatal("paused participation accepted")
	}
	if e := c.Transition("resume", now); e != nil {
		t.Fatal(e)
	}
	if e := c.Transition("close", now); e != nil {
		t.Fatal(e)
	}
	if e := c.Transition("resume", now); !errors.Is(e, ErrState) {
		t.Fatal("completed campaign resumed")
	}
}

func TestScheduledRules(t *testing.T) {
	c := validCampaign()
	c.Mode = Scheduled
	if e := c.Validate(); !errors.Is(e, ErrInvalid) {
		t.Fatal("missing draw_at accepted")
	}
	draw := c.EndsAt.Add(time.Minute)
	c.DrawAt = &draw
	if e := c.Validate(); e != nil {
		t.Fatal(e)
	}
	c.PerUserLimit = 2
	if e := c.Validate(); !errors.Is(e, ErrInvalid) {
		t.Fatal("multiple registrations accepted")
	}
	c.PerUserLimit = 1
	c.Prizes[0].Stock = 100001
	if e := c.Validate(); !errors.Is(e, ErrInvalid) {
		t.Fatal("oversized scheduled job accepted")
	}
}

func TestCampaignPhaseBoundaries(t *testing.T) {
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	for _, tt := range []struct {
		name       string
		state      State
		mode       Mode
		start, end time.Time
		want       string
	}{
		{"draft", Draft, Instant, now.Add(-time.Hour), now, "draft"},
		{"future", Active, Instant, now.Add(time.Second), now.Add(time.Hour), "upcoming"},
		{"start inclusive", Active, Instant, now, now.Add(time.Hour), "ongoing"},
		{"end exclusive", Active, Instant, now.Add(-time.Hour), now, "ended"},
		{"paused", Paused, Instant, now, now.Add(time.Hour), "paused"},
		{"paused expired", Paused, Instant, now.Add(-time.Hour), now, "ended"},
		{"pending settlement", Active, Scheduled, now.Add(-time.Hour), now, "awaiting_draw"},
		{"paused pending settlement", Paused, Scheduled, now.Add(-time.Hour), now, "awaiting_draw"},
		{"settled", Completed, Scheduled, now.Add(-time.Hour), now, "ended"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			c := Campaign{State: tt.state, Mode: tt.mode, StartsAt: tt.start, EndsAt: tt.end}
			if got := c.PhaseAt(now); got != tt.want {
				t.Fatalf("phase=%s want %s", got, tt.want)
			}
		})
	}
}
