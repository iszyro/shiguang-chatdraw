package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
)

type blockingCampaignStore struct {
	application.Store
	entered chan struct{}
	release chan struct{}
}

func (s *blockingCampaignStore) GetCampaign(ctx context.Context, id string) (application.CampaignView, error) {
	s.entered <- struct{}{}
	select {
	case <-s.release:
		return application.CampaignView{Campaign: draw.Campaign{ID: id, State: draw.Active}}, nil
	case <-ctx.Done():
		return application.CampaignView{}, ctx.Err()
	}
}

// Hold business requests open together so a fixed 256-slot admission gate
// cannot be hidden by fast responses releasing slots between requests.
func TestAPIAllowsMoreThan256SimultaneousRequests(t *testing.T) {
	const count = 300
	store := &blockingCampaignStore{entered: make(chan struct{}, count), release: make(chan struct{})}
	handler := New(application.Service{Store: store}, "test-admin-key-at-least-24-bytes")
	results := make(chan int, count)
	var wg sync.WaitGroup
	var once sync.Once
	release := func() { once.Do(func() { close(store.release) }) }
	defer func() { release(); wg.Wait() }()
	for range count {
		wg.Go(func() {
			r := httptest.NewRequest(http.MethodGet, "/api/v1/campaigns/544925a7-e810-48bd-ae07-984a754ab552", nil)
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			results <- w.Code
		})
	}
	timer := time.NewTimer(3 * time.Second)
	defer timer.Stop()
	for admitted := 0; admitted < count; admitted++ {
		select {
		case <-store.entered:
		case <-timer.C:
			t.Fatalf("only %d/%d simultaneous requests reached the application", admitted, count)
		}
	}
	release()
	wg.Wait()
	close(results)
	for status := range results {
		if status != http.StatusOK {
			t.Errorf("request rejected: HTTP %d", status)
		}
	}
}
