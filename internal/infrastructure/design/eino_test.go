package design_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
	"shiguang-chatdraw/internal/infrastructure/design"
	"shiguang-chatdraw/internal/transport/httpapi"
)

func request(provider string) application.DesignRequest {
	return application.DesignRequest{Provider: provider, Prompt: "奖品改为横向滑动卡片", History: []application.DesignMessage{{Role: "user", Content: "使用蓝色"}, {Role: "assistant", Content: "使用蓝色主题"}}, Campaign: draw.Campaign{Name: "冬日好礼", Mode: draw.Instant, StartsAt: time.Now(), EndsAt: time.Now().Add(time.Hour), PerUserLimit: 1, MissWeight: 1, Prizes: []draw.Prize{{Name: "咖啡券", Stock: 20, Weight: 1}}}}
}

func newDesigner(t *testing.T, handler http.HandlerFunc) *design.Designer {
	t.Helper()
	upstream := httptest.NewServer(handler)
	t.Cleanup(upstream.Close)
	d, err := design.New(context.Background(), design.Config{OpenAIKey: "fake-openai", OpenAIBaseURL: upstream.URL, OpenAIModel: "test-openai", DeepSeekKey: "fake-deepseek", DeepSeekBaseURL: upstream.URL, DeepSeekModel: "test-deepseek"})
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func completion(w http.ResponseWriter, content string) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"id": "test", "model": "test", "object": "chat.completion", "choices": []any{map[string]any{"index": 0, "finish_reason": "stop", "message": map[string]string{"role": "assistant", "content": content}}}})
}

func resultHTML(html string) string {
	data, _ := json.Marshal(map[string]string{"message": "已改为滑动卡片", "html": html})
	return string(data)
}

func TestEinoProvidersAndSteps(t *testing.T) {
	for _, provider := range []string{"openai", "deepseek"} {
		t.Run(provider, func(t *testing.T) {
			d := newDesigner(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer fake-"+provider {
					t.Errorf("unexpected authorization")
				}
				var input struct {
					Model    string                           `json:"model"`
					Messages []struct{ Role, Content string } `json:"messages"`
				}
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
					t.Error(err)
				}
				if input.Model != "test-"+provider {
					t.Errorf("model = %s", input.Model)
				}
				all, _ := json.Marshal(input.Messages)
				for _, expected := range []string{"冬日好礼", "咖啡券", "使用蓝色主题", "横向滑动卡片", "/h5/v1/sdk.js"} {
					if !strings.Contains(string(all), expected) {
						t.Errorf("missing context %s", expected)
					}
				}
				if len(input.Messages) == 0 || input.Messages[0].Role != "system" || !strings.Contains(input.Messages[0].Content, "自定义模板只依赖 SDK") || !strings.Contains(input.Messages[0].Content, "禁止引用默认模板专用的脚本和样式") {
					t.Error("missing SDK-only custom template instructions")
				}
				completion(w, resultHTML(h5.DefaultTemplate))
			})
			var events []application.DesignEvent
			err := d.Design(context.Background(), request(provider), func(e application.DesignEvent) error { events = append(events, e); return nil })
			if err != nil {
				t.Fatal(err)
			}
			if len(events) != 6 {
				t.Fatalf("events = %#v", events)
			}
			for i, step := range []string{"activity_type", "prizes", "template", "generate", "validate"} {
				if events[i].Type != "tip" || events[i].Step != step {
					t.Errorf("event %d = %#v", i, events[i])
				}
			}
			if events[5].Type != "result" || events[5].HTML != h5.DefaultTemplate {
				t.Fatal("missing validated template")
			}
		})
	}
}

func TestRejectInvalidOutput(t *testing.T) {
	for _, output := range []string{"not json", resultHTML("<html><head></head><body></body></html>"), resultHTML(`<html><head><script src="/h5/v1/sdk.js"></script></head><body>{{.Campaign.Unknown}}</body></html>`), resultHTML(strings.Repeat("a", h5.MaxTemplateBytes+1))} {
		t.Run(fmt.Sprintf("output_%d", len(output)), func(t *testing.T) {
			d := newDesigner(t, func(w http.ResponseWriter, r *http.Request) { completion(w, output) })
			err := d.Design(context.Background(), request("openai"), func(e application.DesignEvent) error {
				if e.Type == "result" {
					t.Error("invalid output delivered")
				}
				return nil
			})
			if err == nil {
				t.Fatal("expected validation failure")
			}
		})
	}
}

func TestDesignSSEFlushesBeforeModelCompletes(t *testing.T) {
	release := make(chan struct{})
	d := newDesigner(t, func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
			completion(w, resultHTML(h5.DefaultTemplate))
		case <-r.Context().Done():
		}
	})
	server := httptest.NewServer(httpapi.NewWithDesigner(application.Service{}, "admin-key", nil, d))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	body, _ := json.Marshal(request("deepseek"))
	req, _ := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/admin/templates/design", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer admin-key")
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != 200 || !strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("unexpected response: %v", response)
	}
	reader := bufio.NewReader(response.Body)
	var prefix strings.Builder
	for !strings.Contains(prefix.String(), `"step":"generate"`) {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		prefix.WriteString(line)
	}
	close(release)
	rest, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(rest), "event: result") {
		t.Fatalf("missing result: %s", rest)
	}
}

func TestDesignHTTPRejectsBeforeCallingProvider(t *testing.T) {
	var calls atomic.Int32
	d := newDesigner(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		completion(w, resultHTML(h5.DefaultTemplate))
	})
	for _, tc := range []struct {
		name, auth, provider, prompt string
		want                         int
	}{
		{"unauthorized", "", "openai", "设计", 401},
		{"unknown provider", "Bearer admin-key", "other", "设计", 400},
		{"empty prompt", "Bearer admin-key", "openai", "", 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := request(tc.provider)
			input.Prompt = tc.prompt
			body, _ := json.Marshal(input)
			req := httptest.NewRequest("POST", "/api/admin/templates/design", bytes.NewReader(body))
			req.Header.Set("Authorization", tc.auth)
			recorder := httptest.NewRecorder()
			httpapi.NewWithDesigner(application.Service{}, "admin-key", nil, d).ServeHTTP(recorder, req)
			if recorder.Code != tc.want {
				t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
			}
		})
	}
	if calls.Load() != 0 {
		t.Fatalf("unexpected upstream calls: %d", calls.Load())
	}
}

func TestUnavailableAndStreamFailure(t *testing.T) {
	d, err := design.New(context.Background(), design.Config{})
	if err != nil {
		t.Fatal(err)
	}
	providers, err := d.Providers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range providers {
		if p.Available {
			t.Fatal("unconfigured provider available")
		}
	}
	body, _ := json.Marshal(request("openai"))
	req := httptest.NewRequest("POST", "/api/admin/templates/design", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer key")
	response := httptest.NewRecorder()
	httpapi.NewWithDesigner(application.Service{}, "key", nil, d).ServeHTTP(response, req)
	if response.Code != 503 || !strings.Contains(response.Body.String(), "design_unavailable") {
		t.Fatal(response.Body.String())
	}
	d = newDesigner(t, func(w http.ResponseWriter, r *http.Request) { http.Error(w, "secret upstream detail", 400) })
	req = httptest.NewRequest("POST", "/api/admin/templates/design", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer key")
	response = httptest.NewRecorder()
	httpapi.NewWithDesigner(application.Service{}, "key", nil, d).ServeHTTP(response, req)
	if !strings.Contains(response.Body.String(), "event: error") || strings.Contains(response.Body.String(), "secret upstream detail") || strings.Contains(response.Body.String(), "event: result") {
		t.Fatal(response.Body.String())
	}
}

func TestDesignCancellation(t *testing.T) {
	entered := make(chan struct{})
	cancelled := make(chan struct{})
	d := newDesigner(t, func(w http.ResponseWriter, r *http.Request) {
		// Consume request body so net/http can observe a disconnected client.
		_, _ = io.Copy(io.Discard, r.Body)
		close(entered)
		select {
		case <-r.Context().Done():
			close(cancelled)
		case <-time.After(3 * time.Second):
		}
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- d.Design(ctx, request("openai"), func(e application.DesignEvent) error { return nil }) }()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("model not called")
	}
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("expected cancellation")
		}
	case <-time.After(time.Second):
		t.Fatal("design did not cancel")
	}
	select {
	case <-cancelled:
	case <-time.After(time.Second):
		t.Fatal("upstream request did not cancel")
	}
}
