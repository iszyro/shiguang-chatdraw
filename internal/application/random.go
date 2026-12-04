package application

import (
	"crypto/rand"
	"fmt"
	"sync"

	"shiguang-chatdraw/internal/domain/draw"
)

func newID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 15) | 64
	b[8] = (b[8] & 63) | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

var samplerCache = struct {
	sync.RWMutex
	items map[string]*draw.Sampler
}{items: make(map[string]*draw.Sampler)}

func samplerFor(c draw.Campaign) (*draw.Sampler, error) {
	// Only published campaigns are sampled; their prize definitions are immutable.
	key := c.ID
	samplerCache.RLock()
	cached := samplerCache.items[key]
	samplerCache.RUnlock()
	if cached != nil {
		return cached, nil
	}
	compiled, err := draw.NewSampler(c.Prizes, c.MissWeight)
	if err != nil {
		return nil, err
	}
	samplerCache.Lock()
	defer samplerCache.Unlock()
	if len(samplerCache.items) >= 1024 {
		clear(samplerCache.items)
	}
	samplerCache.items[key] = compiled
	return compiled, nil
}
