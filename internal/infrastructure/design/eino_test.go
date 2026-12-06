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
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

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
	d, err := design.New(context.Background(), &providerStore{configs: map[string]application.DesignProviderConfig{
		"openai":   {ID: "openai", APIKey: "fake-openai", BaseURL: upstream.URL, Models: []string{"test-openai"}, DefaultModel: "test-openai", Enabled: true},
		"deepseek": {ID: "deepseek", APIKey: "fake-deepseek", BaseURL: upstream.URL, Models: []string{"test-deepseek"}, DefaultModel: "test-deepseek", Enabled: true},
	}})
	if err != nil {
		t.Fatal(err)
	}
	return d
}

// Existing generation scenarios explicitly authorize generation in the intent response.
func newGeneratingDesigner(t *testing.T, handler http.HandlerFunc) *design.Designer {
	return newDesigner(t, func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
			return
		}
		var input struct {
			Messages []struct{ Content string } `json:"messages"`
		}
		if err := json.Unmarshal(body, &input); err != nil {
			t.Error(err)
			return
		}
		if len(input.Messages) > 0 && strings.Contains(input.Messages[0].Content, "先判断用户最新消息的意图") {
			completion(w, `{"intent":"generate","message":""}`)
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		handler(w, r)
	})
}

func completion(w http.ResponseWriter, content string) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"id": "test", "model": "test", "object": "chat.completion", "choices": []any{map[string]any{"index": 0, "finish_reason": "stop", "message": map[string]string{"role": "assistant", "content": content}}}})
}

func streamChunk(w http.ResponseWriter, content string) {
	w.Header().Set("Content-Type", "text/event-stream")
	data, _ := json.Marshal(map[string]any{"id": "test", "model": "test", "object": "chat.completion.chunk", "choices": []any{map[string]any{"index": 0, "delta": map[string]string{"role": "assistant", "content": content}}}})
	fmt.Fprintf(w, "data: %s\n\n", data)
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
}

func streamCompletion(w http.ResponseWriter, content string) {
	streamChunk(w, content)
	fmt.Fprint(w, "data: [DONE]\n\n")
}

func resultHTML(html string) string {
	data, _ := json.Marshal(map[string]string{"message": "已改为滑动卡片", "html": html})
	return string(data)
}

func TestEinoProvidersAndSteps(t *testing.T) {
	for _, provider := range []string{"openai", "deepseek"} {
		t.Run(provider, func(t *testing.T) {
			d := newGeneratingDesigner(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer fake-"+provider {
					t.Errorf("unexpected authorization")
				}
				var input struct {
					Model    string                           `json:"model"`
					Stream   bool                             `json:"stream"`
					Messages []struct{ Role, Content string } `json:"messages"`
				}
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
					t.Error(err)
				}
				if !input.Stream {
					t.Error("generation must request streaming")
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
				streamCompletion(w, resultHTML(h5.DefaultTemplate))
			})
			var events []application.DesignEvent
			progress := 0
			err := d.Design(context.Background(), request(provider), func(e application.DesignEvent) error {
				if e.Type == "progress" {
					progress++
					if e.Characters <= 0 || e.HTML != "" {
						t.Errorf("invalid progress: %#v", e)
					}
					return nil
				}
				events = append(events, e)
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			if len(events) != 6 || progress == 0 {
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
			d := newGeneratingDesigner(t, func(w http.ResponseWriter, r *http.Request) { streamCompletion(w, output) })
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
	d := newGeneratingDesigner(t, func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
			streamCompletion(w, resultHTML(h5.DefaultTemplate))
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
	d := newGeneratingDesigner(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		streamCompletion(w, resultHTML(h5.DefaultTemplate))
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
	d, err := design.New(context.Background(), &providerStore{configs: map[string]application.DesignProviderConfig{}})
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
	d = newGeneratingDesigner(t, func(w http.ResponseWriter, r *http.Request) { http.Error(w, "secret upstream detail", 400) })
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
	d := newGeneratingDesigner(t, func(w http.ResponseWriter, r *http.Request) {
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

func TestChatRepliesWithoutGenerating(t *testing.T) {
	for _, provider := range []string{"openai", "deepseek"} {
		t.Run(provider, func(t *testing.T) {
			var calls atomic.Int32
			d := newDesigner(t, func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				var input struct {
					Messages []struct{ Role, Content string }
				}
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
					t.Error(err)
				}
				all, _ := json.Marshal(input.Messages)
				for _, expected := range []string{"冬日好礼", "咖啡券", "使用蓝色主题", "你觉得页面配色如何"} {
					if !strings.Contains(string(all), expected) {
						t.Errorf("missing context %s", expected)
					}
				}
				completion(w, `{"intent":"chat","message":"蓝色适合作为主色，可以搭配暖色突出参与按钮。"}`)
			})
			input := request(provider)
			input.Prompt = "你觉得页面配色如何？先不要生成"
			server := httptest.NewServer(httpapi.NewWithDesigner(application.Service{}, "key", nil, d))
			defer server.Close()
			body, _ := json.Marshal(input)
			req, _ := http.NewRequest("POST", server.URL+"/api/admin/templates/design", bytes.NewReader(body))
			req.Header.Set("Authorization", "Bearer key")
			response, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			data, err := io.ReadAll(response.Body)
			if err != nil {
				t.Fatal(err)
			}
			if response.StatusCode != 200 || !strings.Contains(string(data), "event: reply") || strings.Contains(string(data), "event: tip") || strings.Contains(string(data), "event: result") {
				t.Fatalf("unexpected chat response: %s", data)
			}
			if calls.Load() != 1 {
				t.Fatalf("chat called model %d times", calls.Load())
			}
		})
	}
}

func TestInvalidIntentDoesNotGenerate(t *testing.T) {
	for _, output := range []string{`not json`, `{"intent":"unknown"}`, `{"intent":"chat","message":""}`, resultHTML(h5.DefaultTemplate)} {
		var calls atomic.Int32
		d := newDesigner(t, func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			completion(w, output)
		})
		err := d.Design(context.Background(), request("openai"), func(e application.DesignEvent) error {
			t.Errorf("unexpected event after invalid intent: %#v", e)
			return nil
		})
		if err == nil || calls.Load() != 1 {
			t.Fatalf("invalid intent accepted: %v, calls %d", err, calls.Load())
		}
	}
}

func TestStreamReportsProgressBeforeCompletion(t *testing.T) {
	for _, provider := range []string{"openai", "deepseek"} {
		t.Run(provider, func(t *testing.T) {
			release := make(chan struct{})
			var once sync.Once
			defer once.Do(func() { close(release) })
			output := resultHTML(h5.DefaultTemplate)
			d := newGeneratingDesigner(t, func(w http.ResponseWriter, r *http.Request) {
				streamChunk(w, output[:32])
				select {
				case <-release:
					streamCompletion(w, output[32:])
				case <-r.Context().Done():
				}
			})
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			characters := 0
			gotResult := false
			err := d.Design(ctx, request(provider), func(e application.DesignEvent) error {
				if e.Type == "progress" {
					if e.Characters <= characters {
						t.Errorf("progress did not increase: %#v", e)
					}
					characters = e.Characters
					once.Do(func() { close(release) })
				}
				if e.Type == "result" {
					gotResult = true
				}
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			if !gotResult || characters != utf8.RuneCountInString(output) {
				t.Fatalf("missing final result/progress: result=%v characters=%d", gotResult, characters)
			}
		})
	}
}

func TestSteeringContinuesOneSSETask(t *testing.T) {
	for _, provider := range []string{"openai", "deepseek"} {
		t.Run(provider, func(t *testing.T) {
			var generations atomic.Int32
			d := newGeneratingDesigner(t, func(w http.ResponseWriter, r *http.Request) {
				body, _ := io.ReadAll(r.Body)
				if generations.Add(1) == 1 {
					streamChunk(w, `{"message":"初稿`)
					<-r.Context().Done()
					return
				}
				for _, text := range []string{"奖品改为横向滑动卡片", "按钮改为红色", "冬日好礼", "使用蓝色主题"} {
					if !strings.Contains(string(body), text) {
						t.Errorf("lost task context: %s", text)
					}
				}
				streamCompletion(w, resultHTML(h5.DefaultTemplate))
			})
			server := httptest.NewServer(httpapi.NewWithDesigner(application.Service{}, "key", nil, d))
			defer server.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			input := request(provider)
			input.TaskID = "b82d7383-d4e4-4605-b27b-4dde7009fb52"
			body, _ := json.Marshal(input)
			req, _ := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/admin/templates/design", bytes.NewReader(body))
			req.Header.Set("Authorization", "Bearer key")
			response, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			reader := bufio.NewReader(response.Body)
			var events strings.Builder
			for !strings.Contains(events.String(), `"type":"progress"`) {
				line, err := reader.ReadString('\n')
				if err != nil {
					t.Fatal(err)
				}
				events.WriteString(line)
			}
			post := func(auth string) int {
				r, _ := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/admin/templates/design/"+input.TaskID+"/messages", strings.NewReader(`{"prompt":"按钮改为红色"}`))
				r.Header.Set("Authorization", auth)
				res, err := http.DefaultClient.Do(r)
				if err != nil {
					t.Fatal(err)
				}
				defer res.Body.Close()
				return res.StatusCode
			}
			if status := post(""); status != 401 {
				t.Fatalf("unauthorized steering: %d", status)
			}
			if status := post("Bearer key"); status != 202 {
				t.Fatalf("steering rejected: %d", status)
			}
			rest, err := io.ReadAll(reader)
			if err != nil {
				t.Fatal(err)
			}
			events.Write(rest)
			for _, kind := range []string{"ready", "result"} {
				if strings.Count(events.String(), "event: "+kind+"\n") != 1 {
					t.Fatalf("expected one %s in same task: %s", kind, events.String())
				}
			}
			if !strings.Contains(events.String(), `"step":"steer"`) || strings.Contains(events.String(), "event: error") {
				t.Fatalf("missing steering continuation: %s", events.String())
			}
			if generations.Load() != 2 {
				t.Fatalf("unexpected model continuations: %d", generations.Load())
			}
			if status := post("Bearer key"); status != 409 {
				t.Fatalf("finished task accepted message: %d", status)
			}
		})
	}
}
