package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestRetryDelayHonorsBackpressure(t *testing.T) {
	for range 100 {
		d := retryDelay("1", 0)
		if d < time.Second || d >= 1250*time.Millisecond {
			t.Fatalf("Retry-After not respected: %s", d)
		}
		d = retryDelay("99999", 0)
		if d < 30*time.Second || d >= 30250*time.Millisecond {
			t.Fatalf("excessive Retry-After not capped: %s", d)
		}
	}
}
func TestRetryDelayWithDateOrMissingHeader(t *testing.T) {
	d := retryDelay(time.Now().Add(3*time.Second).UTC().Format(http.TimeFormat), 0)
	if d < time.Second || d > 3250*time.Millisecond {
		t.Fatalf("HTTP-date not respected: %s", d)
	}
	for _, header := range []string{"", "invalid", "-1"} {
		d = retryDelay(header, 90)
		if d < time.Second || d >= 1250*time.Millisecond {
			t.Fatalf("backoff not bounded for %q: %s", header, d)
		}
	}
}

func TestDevelopmentSession(t *testing.T) {
	for _, scenario := range []string{"session", "disabled", "missing-cookie"} {
		t.Run(scenario, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "POST" || r.URL.Path != "/api/auth/dev-login" {
					t.Errorf("unexpected login request: %s %s", r.Method, r.URL.Path)
				}
				var input struct {
					UserID string `json:"user_id"`
				}
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil || input.UserID != "load-1" {
					t.Errorf("unexpected login identity: %+v %v", input, err)
				}
				if scenario == "disabled" {
					w.WriteHeader(http.StatusNotFound)
				} else if scenario == "session" {
					http.SetCookie(w, &http.Cookie{Name: "shiguang_chatdraw_session", Value: "session-token", Path: "/api", HttpOnly: true})
				}
			}))
			defer server.Close()
			cookie, err := developmentSession(server.Client(), server.URL, "load-1")
			if scenario == "session" {
				if err != nil || cookie.Value != "session-token" {
					t.Fatalf("missing session: %v %v", cookie, err)
				}
			} else if err == nil {
				t.Fatal("login failure ignored")
			}
		})
	}
}
