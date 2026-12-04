package draw

import (
	"crypto/rand"
	"math/big"
	"sort"
)

type Random func(n int64) (int64, error)

func SecureRandom(n int64) (int64, error) {
	if n <= 0 {
		return 0, ErrInvalid
	}
	v, err := rand.Int(rand.Reader, big.NewInt(n))
	if err != nil {
		return 0, err
	}
	return v.Int64(), nil
}

// Sampler uses integer cumulative weights: O(n) construction, O(log n) draw,
// O(n) storage. Exhausted inventory never changes this probability distribution.
type Sampler struct {
	cumulative []int64
	total      int64
}

func NewSampler(prizes []Prize, miss int64) (*Sampler, error) {
	s := &Sampler{}
	if miss < 0 || miss > 1_000_000_000 {
		return nil, ErrInvalid
	}
	if len(prizes) > 50 {
		return nil, ErrInvalid
	}
	for _, p := range prizes {
		if p.Weight < 0 || p.Weight > 1_000_000_000 {
			return nil, ErrInvalid
		}
		s.total += p.Weight
		s.cumulative = append(s.cumulative, s.total)
	}
	s.total += miss
	if s.total == 0 {
		return nil, ErrInvalid
	}
	return s, nil
}

// Pick returns -1 for a miss. Sampler is immutable and safe for concurrent use.
func (s *Sampler) Pick(random Random) (int, error) {
	x, err := random(s.total)
	if err != nil {
		return -1, err
	}
	i := sort.Search(len(s.cumulative), func(i int) bool { return s.cumulative[i] > x })
	if i == len(s.cumulative) {
		return -1, nil
	}
	return i, nil
}

// Reservoir selects uniform participants without replacement in O(N) time and
// O(K) memory. Shuffling prevents enrollment order from determining prize tier.
type Reservoir struct {
	IDs      []string
	seen     int64
	capacity int
	random   Random
}

func NewReservoir(capacity int, random Random) *Reservoir {
	return &Reservoir{capacity: capacity, random: random}
}
func (r *Reservoir) Add(id string) error {
	r.seen++
	if len(r.IDs) < r.capacity {
		r.IDs = append(r.IDs, id)
		return nil
	}
	i, err := r.random(r.seen)
	if err != nil {
		return err
	}
	if i < int64(r.capacity) {
		r.IDs[i] = id
	}
	return nil
}
func (r *Reservoir) Shuffle() error {
	for i := len(r.IDs) - 1; i > 0; i-- {
		j, err := r.random(int64(i + 1))
		if err != nil {
			return err
		}
		r.IDs[i], r.IDs[j] = r.IDs[j], r.IDs[i]
	}
	return nil
}
