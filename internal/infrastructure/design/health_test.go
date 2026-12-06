package design_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/infrastructure/design"
	"shiguang-chatdraw/internal/transport/httpapi"
)

func TestProviderHealthUsesDraftWithoutSaving(t *testing.T) {
	for _, provider := range []string{"openai", "deepseek"} {
		t.Run(provider, func(t *testing.T) {
			expectedKey := "saved-secret"
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer "+expectedKey {
					t.Error("wrong key")
				}
				var input struct {
					Model     string `json:"model"`
					MaxTokens int    `json:"max_tokens"`
				}
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
					t.Error(err)
				}
				if input.Model != "draft-model" || input.MaxTokens != 16 {
					t.Errorf("unexpected health request: %#v", input)
				}
				completion(w, "OK")
			}))
			defer upstream.Close()
			store := &providerStore{configs: map[string]application.DesignProviderConfig{provider: {ID: provider, APIKey: "saved-secret", BaseURL: "https://saved.example/v1", Models: []string{"saved-model"}, DefaultModel: "saved-model"}}}
			d, err := design.New(context.Background(), store)
			if err != nil {
				t.Fatal(err)
			}
			handler := httpapi.NewWithDesigner(application.Service{}, "admin", nil, d)
			update := application.DesignProviderUpdate{BaseURL: upstream.URL, Models: []string{"draft-model"}, DefaultModel: "draft-model"}
			for _, key := range []string{"", "draft-secret"} {
				update.APIKey = key
				if key != "" {
					expectedKey = key
				}
				body, _ := json.Marshal(update)
				req := httptest.NewRequest("POST", "/api/admin/templates/design/providers/"+provider+"/healthz", bytes.NewReader(body))
				req.Header.Set("Authorization", "Bearer admin")
				response := httptest.NewRecorder()
				handler.ServeHTTP(response, req)
				if response.Code != 200 || !strings.Contains(response.Body.String(), `"ok":true`) {
					t.Fatal(response.Code, response.Body.String())
				}
				if strings.Contains(response.Body.String(), "secret") {
					t.Fatal("credential exposed")
				}
			}
			configs, _ := store.DesignProviderConfigs(context.Background())
			if len(configs) != 1 || configs[0].BaseURL != "https://saved.example/v1" || configs[0].APIKey != "saved-secret" || configs[0].DefaultModel != "saved-model" {
				t.Fatal("health modified saved settings")
			}
		})
	}
}

func TestProviderHealthErrors(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "private-upstream-detail", 401) }))
	defer upstream.Close()
	d, err := design.New(context.Background(), savedHealthStore(upstream.URL, "saved-secret"))
	if err != nil {
		t.Fatal(err)
	}
	handler := httpapi.NewWithDesigner(application.Service{}, "admin", nil, d)
	for _, tc := range []struct {
		name, auth string
		clear      bool
		want       int
	}{
		{"auth required", "", false, 401},
		{"clear means no key", "Bearer admin", true, 400},
		{"upstream failed", "Bearer admin", false, 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			update := application.DesignProviderUpdate{BaseURL: upstream.URL, Models: []string{"model"}, DefaultModel: "model", ClearAPIKey: tc.clear}
			body, _ := json.Marshal(update)
			req := httptest.NewRequest("POST", "/api/admin/templates/design/providers/openai/healthz", bytes.NewReader(body))
			req.Header.Set("Authorization", tc.auth)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, req)
			if response.Code != tc.want {
				t.Fatal(response.Code, response.Body.String())
			}
			if strings.Contains(response.Body.String(), "private-upstream-detail") || strings.Contains(response.Body.String(), "saved-secret") {
				t.Fatal("upstream detail exposed")
			}
		})
	}
}

func TestProviderHealthDeadline(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = io.Copy(io.Discard, r.Body); <-r.Context().Done() }))
	defer upstream.Close()
	d, err := design.New(context.Background(), savedHealthStore(upstream.URL, "saved-secret"))
	if err != nil {
		t.Fatal(err)
	}
	update := application.DesignProviderUpdate{BaseURL: upstream.URL, Models: []string{"model"}, DefaultModel: "model"}
	body, _ := json.Marshal(update)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	req := httptest.NewRequest("POST", "/api/admin/templates/design/providers/openai/healthz", bytes.NewReader(body)).WithContext(ctx)
	req.Header.Set("Authorization", "Bearer admin")
	response := httptest.NewRecorder()
	httpapi.NewWithDesigner(application.Service{}, "admin", nil, d).ServeHTTP(response, req)
	if response.Code != 504 {
		t.Fatal(response.Code, response.Body.String())
	}
}

func TestProviderHealthExplainsRefusedPort(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	address := upstream.URL
	upstream.Close()
	d, err := design.New(context.Background(), savedHealthStore(address, "private-key"))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(application.DesignProviderUpdate{BaseURL: address, Models: []string{"model"}, DefaultModel: "model"})
	req := httptest.NewRequest("POST", "/api/admin/templates/design/providers/openai/healthz", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer admin")
	response := httptest.NewRecorder()
	httpapi.NewWithDesigner(application.Service{}, "admin", nil, d).ServeHTTP(response, req)
	if response.Code != 502 || !strings.Contains(response.Body.String(), "design_connection_refused") || !strings.Contains(response.Body.String(), "localhost") {
		t.Fatalf("missing actionable error: %d %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "private-key") {
		t.Fatal("credential exposed")
	}
}

func savedHealthStore(url, key string) *providerStore {
	return &providerStore{configs: map[string]application.DesignProviderConfig{"openai": {ID: "openai", APIKey: key, BaseURL: url, Models: []string{"model"}, DefaultModel: "model", Enabled: true}}}
}
