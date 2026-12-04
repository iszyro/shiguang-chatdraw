package httpapi

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
)

func TestTemplateEndpointsAreAdminOnlyAndPreviewNeedsNoDatabase(t *testing.T) {
	handler := New(application.Service{}, "template-test-key")
	c := draw.Campaign{Name: "预览活动", TemplateHTML: h5.DefaultTemplate, Mode: draw.Instant, StartsAt: time.Now(), EndsAt: time.Now().Add(time.Hour), PerUserLimit: 1, Prizes: []draw.Prize{{ID: "p", Name: "礼盒", Stock: 10, Weight: 1}}}
	body, _ := json.Marshal(map[string]any{"campaign": c, "phase": "active", "result": "won"})
	for _, token := range []string{"", "Bearer template-test-key"} {
		for _, path := range []string{"/api/admin/templates/default", "/api/admin/templates/preview"} {
			method := "GET"
			if strings.HasSuffix(path, "preview") {
				method = "POST"
			}
			r := httptest.NewRequest(method, path, strings.NewReader(string(body)))
			r.Header.Set("Authorization", token)
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if token == "" {
				if w.Code != 401 {
					t.Fatal(w.Code)
				}
				continue
			}
			if w.Code != 200 {
				t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
			}
			var result struct {
				HTML string `json:"html"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if strings.HasSuffix(path, "preview") && (!strings.Contains(result.HTML, `"preview":true`) || !strings.Contains(result.HTML, "预览活动")) {
				t.Fatal("not a simulated static page")
			}
		}
	}
}
