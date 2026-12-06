package draw

import (
	"errors"
	"sync"
	"testing"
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
