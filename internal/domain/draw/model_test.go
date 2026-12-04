package draw

import (
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestSamplerExactIntervals(t *testing.T) {
	s, err := NewSampler([]Prize{{Weight: 0}, {Weight: 1}, {Weight: 9}, {Weight: 20}}, 70)
	if err != nil {
		t.Fatal(err)
	}
	counts := map[int]int{}
	for x := int64(0); x < 100; x++ {
		index, e := s.Pick(func(n int64) (int64, error) {
			if n != 100 {
				t.Fatalf("bound=%d", n)
			}
			return x, nil
		})
		if e != nil {
			t.Fatal(e)
		}
		counts[index]++
	}
	for index, want := range map[int]int{0: 0, 1: 1, 2: 9, 3: 20, -1: 70} {
		if counts[index] != want {
			t.Fatalf("index %d: got %d want %d", index, counts[index], want)
		}
	}
}
func TestSamplerConcurrentAndSecureBounds(t *testing.T) {
	s, _ := NewSampler([]Prize{{Weight: 1}, {Weight: 2}}, 3)
	var wg sync.WaitGroup
	for range 32 {
		wg.Go(func() {
			for range 1000 {
				i, e := s.Pick(SecureRandom)
				if e != nil || i < -1 || i > 1 {
					t.Errorf("invalid sample %d %v", i, e)
					return
				}
			}
		})
	}
	wg.Wait()
	if _, e := NewSampler([]Prize{{Weight: 0}}, 0); !errors.Is(e, ErrInvalid) {
		t.Fatal("zero distribution accepted")
	}
	if _, e := NewSampler([]Prize{{Weight: -1}}, 1); !errors.Is(e, ErrInvalid) {
		t.Fatal("negative weight accepted")
	}
}
func TestReservoirUniformInclusion(t *testing.T) {
	// For N=3,K=2 there are three equally likely replacement indices.
	counts := map[string]int{}
	for choice := int64(0); choice < 3; choice++ {
		r := NewReservoir(2, func(n int64) (int64, error) {
			if n != 3 {
				t.Fatalf("bound=%d", n)
			}
			return choice, nil
		})
		for _, id := range []string{"a", "b", "c"} {
			if e := r.Add(id); e != nil {
				t.Fatal(e)
			}
		}
		if r.IDs[0] == r.IDs[1] {
			t.Fatal("duplicate selection")
		}
		for _, id := range r.IDs {
			counts[id]++
		}
	}
	for _, id := range []string{"a", "b", "c"} {
		if counts[id] != 2 {
			t.Fatalf("unequal inclusion for %s: %d", id, counts[id])
		}
	}
	r := NewReservoir(5, SecureRandom)
	for _, id := range []string{"a", "b"} {
		_ = r.Add(id)
	}
	if e := r.Shuffle(); e != nil {
		t.Fatal(e)
	}
	if len(r.IDs) != 2 {
		t.Fatal("wrong size")
	}
}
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
func BenchmarkWeightedSampler(b *testing.B) {
	p := make([]Prize, 50)
	for i := range p {
		p[i].Weight = int64(i + 1)
	}
	s, _ := NewSampler(p, 100)
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			_, _ = s.Pick(SecureRandom)
		}
	})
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

func TestPrizeImageURL(t *testing.T) {
	for _, tc := range []struct {
		url   string
		valid bool
	}{
		{"", true},
		{"https://example.com/gift.jpg?size=large&v=1", true},
		{"http://example.com/礼物.png", true},
		{"/gift.jpg", false},
		{"javascript:alert(1)", false},
		{"data:image/png;base64,abc", false},
		{"https://", false},
		{"https://example.com/a b.png", false},
		{"https://user:pass@example.com/gift.jpg", false},
		{"https://example.com/%zz", false},
		{"https://example.com/" + strings.Repeat("a", 2048), false},
	} {
		t.Run(tc.url, func(t *testing.T) {
			c := validCampaign()
			c.Prizes[0].ImageURL = tc.url
			err := c.Validate()
			if tc.valid && err != nil {
				t.Fatal(err)
			}
			if !tc.valid && !errors.Is(err, ErrInvalid) {
				t.Fatalf("expected invalid image URL, got %v", err)
			}
		})
	}
}
