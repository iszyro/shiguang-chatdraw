package design_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
	"shiguang-chatdraw/internal/infrastructure/design"
	"shiguang-chatdraw/internal/transport/httpapi"
)

type providerStore struct {
	mu      sync.Mutex
	configs map[string]application.DesignProviderConfig
}

func (s *providerStore) DesignProviderConfigs(context.Context) ([]application.DesignProviderConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var result []application.DesignProviderConfig
	for _, c := range s.configs {
		c.Models = append([]string(nil), c.Models...)
		result = append(result, c)
	}
	return result, nil
}
func (s *providerStore) SaveDesignProvider(_ context.Context, c application.DesignProviderConfig, replaceKey bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if old, exists := s.configs[c.ID]; exists && !replaceKey {
		c.APIKey = old.APIKey
	}
	c.Models = append([]string(nil), c.Models...)
	s.configs[c.ID] = c
	return nil
}

func TestProviderSettingsAndModelSelection(t *testing.T) {
	// Old environment variables must neither enable providers nor supply credentials.
	for _, prefix := range []string{"OPENAI", "DEEPSEEK"} {
		t.Setenv(prefix+"_API_KEY", "environment-secret")
		t.Setenv(prefix+"_BASE_URL", "https://legacy.example/v1")
		t.Setenv(prefix+"_MODEL", "legacy-model")
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer saved-secret" {
			t.Error("saved key not used")
		}
		var input struct {
			Model    string                     `json:"model"`
			Messages []struct{ Content string } `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&input)
		if input.Model != "custom-model" {
			t.Errorf("model = %s", input.Model)
		}
		if len(input.Messages) > 0 && strings.Contains(input.Messages[0].Content, "先判断用户最新消息的意图") {
			completion(w, `{"intent":"generate","message":""}`)
			return
		}
		streamCompletion(w, resultHTML(h5.DefaultTemplate))
	}))
	defer upstream.Close()
	store := &providerStore{configs: map[string]application.DesignProviderConfig{}}
	d, err := design.New(context.Background(), store)
	if err != nil {
		t.Fatal(err)
	}
	providers, err := d.Providers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, provider := range providers {
		if provider.Available || provider.HasAPIKey || provider.BaseURL == "https://legacy.example/v1" || provider.Model == "legacy-model" {
			t.Fatal("legacy environment settings applied")
		}
	}
	if err := d.Design(context.Background(), request("openai"), func(application.DesignEvent) error { return nil }); !errors.Is(err, application.ErrDesignUnavailable) {
		t.Fatalf("unconfigured provider used legacy environment: %v", err)
	}
	update := application.DesignProviderUpdate{BaseURL: upstream.URL, Models: []string{"default-model", "custom-model"}, DefaultModel: "default-model", APIKey: "saved-secret", Enabled: true}
	body, _ := json.Marshal(update)
	req := httptest.NewRequest("PUT", "/api/admin/templates/design/providers/openai", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer admin")
	response := httptest.NewRecorder()
	httpapi.NewWithDesigner(application.Service{}, "admin", nil, d).ServeHTTP(response, req)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	if strings.Contains(response.Body.String(), "saved-secret") || strings.Contains(response.Body.String(), "environment-secret") || strings.Contains(response.Body.String(), `"api_key"`) {
		t.Fatal("key exposed in response")
	}
	if !strings.Contains(response.Body.String(), `"has_api_key":true`) {
		t.Fatal("missing key status")
	}
	update.APIKey = ""
	if err := d.UpdateProvider(context.Background(), "openai", update); err != nil {
		t.Fatal(err)
	}
	// A new process/Designer reads the same database-backed configuration.
	d, err = design.New(context.Background(), store)
	if err != nil {
		t.Fatal(err)
	}
	input := request("openai")
	input.Model = "custom-model"
	if err := d.Design(context.Background(), input, func(application.DesignEvent) error { return nil }); err != nil {
		t.Fatal(err)
	}
	input.Model = "not-configured"
	if err := d.Design(context.Background(), input, func(application.DesignEvent) error { return nil }); !errors.Is(err, draw.ErrInvalid) {
		t.Fatalf("unexpected error: %v", err)
	}
	update.Enabled = false
	if err := d.UpdateProvider(context.Background(), "openai", update); err != nil {
		t.Fatal(err)
	}
	input.Model = "custom-model"
	if err := d.Design(context.Background(), input, func(application.DesignEvent) error { return nil }); !errors.Is(err, application.ErrDesignUnavailable) {
		t.Fatalf("disabled provider error: %v", err)
	}
	update.Enabled = true
	update.ClearAPIKey = true
	if err := d.UpdateProvider(context.Background(), "openai", update); err != nil {
		t.Fatal(err)
	}
	providers, err = d.Providers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if providers[0].Available || providers[0].HasAPIKey {
		t.Fatal("cleared key still available")
	}
}

func TestProviderSettingsValidation(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(*application.DesignProviderUpdate)
	}{
		{"credential URL", func(u *application.DesignProviderUpdate) { u.BaseURL = "https://user:pass@example.com" }},
		{"invalid URL", func(u *application.DesignProviderUpdate) { u.BaseURL = "file:///tmp/key" }},
		{"empty models", func(u *application.DesignProviderUpdate) { u.Models = nil }},
		{"unknown default", func(u *application.DesignProviderUpdate) { u.DefaultModel = "other" }},
		{"duplicate models", func(u *application.DesignProviderUpdate) { u.Models = []string{"model", "model"} }},
		{"key conflict", func(u *application.DesignProviderUpdate) { u.ClearAPIKey = true; u.APIKey = "new-key" }},
		{"key newline", func(u *application.DesignProviderUpdate) { u.APIKey = "key\nheader" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			u := application.DesignProviderUpdate{BaseURL: "https://example.com/v1", Models: []string{"model"}, DefaultModel: "model", Enabled: true}
			tc.change(&u)
			if !errors.Is(u.Validate(), draw.ErrInvalid) {
				t.Fatal("expected invalid settings")
			}
		})
	}
}
