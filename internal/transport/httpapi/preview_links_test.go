package httpapi

import (
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
)

func TestTemporaryPreviewIsAnUnauthenticatedSimulationSnapshot(t *testing.T) {
	handler := New(application.Service{}, "private-admin-key")
	c := draw.Campaign{Name: "临时预览活动", TemplateHTML: h5.DefaultTemplate, Mode: draw.Instant, StartsAt: time.Now(), EndsAt: time.Now().Add(time.Hour), PerUserLimit: 1, Prizes: []draw.Prize{{ID: "p", Name: "咖啡券", Stock: 10, Weight: 1}}}
	body, _ := json.Marshal(templatePreviewInput{Campaign: c, Phase: "paused", Result: "lost"})
	create := func(auth string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "/api/admin/templates/preview-links", strings.NewReader(string(body)))
		req.Header.Set("Authorization", auth)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		return w
	}
	if w := create(""); w.Code != 401 {
		t.Fatalf("unauthorized creation: %d", w.Code)
	}
	w := create("Bearer private-admin-key")
	if w.Code != 201 {
		t.Fatalf("create: %d %s", w.Code, w.Body.String())
	}
	var link struct {
		URL     string    `json:"url"`
		Expires time.Time `json:"expires_at"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &link); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(link.URL, "/api/previews/") || len(strings.TrimPrefix(link.URL, "/api/previews/")) != 43 || strings.Contains(w.Body.String(), "private-admin-key") {
		t.Fatal("invalid capability link")
	}
	if time.Until(link.Expires) < 59*time.Minute || time.Until(link.Expires) > time.Hour {
		t.Fatal("incorrect expiry")
	}
	page := httptest.NewRecorder()
	handler.ServeHTTP(page, httptest.NewRequest("GET", link.URL, nil))
	if page.Code != 200 {
		t.Fatalf("public preview: %d", page.Code)
	}
	for _, expected := range []string{"临时预览活动", "咖啡券", `"preview":true`, `"phase":"paused"`, `"result":"lost"`} {
		if !strings.Contains(page.Body.String(), expected) {
			t.Errorf("missing snapshot data %s", expected)
		}
	}
	policy := page.Header().Get("Content-Security-Policy")
	if !strings.Contains(policy, "sandbox allow-scripts") || strings.Contains(policy, "allow-same-origin") || !strings.Contains(policy, "connect-src 'none'") {
		t.Fatalf("preview is not isolated: %s", policy)
	}
	if page.Header().Get("Cache-Control") != "no-store" || page.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Fatal("missing preview response headers")
	}
	missing := httptest.NewRecorder()
	handler.ServeHTTP(missing, httptest.NewRequest("GET", "/api/previews/unknown", nil))
	if missing.Code != 404 {
		t.Fatal("unknown link must not expose admin UI")
	}
	// Creation and opening work without a service store: no draft is saved or published.
}

func TestPreviewShareExpiresAndReclaimsCapacity(t *testing.T) {
	var store previewShareStore
	now := time.Now()
	token, _, err := store.put("snapshot", now)
	if err != nil {
		t.Fatal(err)
	}
	if html, status := store.get(token, now.Add(59*time.Minute)); html != "snapshot" || status != 200 {
		t.Fatal("snapshot expired early")
	}
	if _, status := store.get(token, now.Add(time.Hour)); status != 410 || store.bytes != 0 {
		t.Fatal("expired snapshot not reclaimed")
	}
	for i := 0; i < previewLinkCapacity; i++ {
		if _, _, err := store.put("snapshot", now); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := store.put("snapshot", now); !errors.Is(err, draw.ErrBusy) {
		t.Fatal("capacity must be bounded")
	}
	if _, _, err := store.put("fresh", now.Add(time.Hour)); err != nil {
		t.Fatal("expired links did not free capacity")
	}
	if len(store.items) != 1 || store.bytes != len("fresh") {
		t.Fatal("unexpected retained snapshots")
	}
}
