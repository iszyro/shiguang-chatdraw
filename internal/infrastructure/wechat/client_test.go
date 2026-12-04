package wechat

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"shiguang-chatdraw/internal/domain/identity"
)

func TestExchangeKeepsSecretsOnServer(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("appid") != "wx-app" || q.Get("secret") != "server-secret" || q.Get("code") != "one-time-code" || q.Get("grant_type") != "authorization_code" {
			t.Error("incorrect exchange request")
		}
		w.Write([]byte(`{"access_token":"private-token","openid":"openid-123"}`))
	}))
	defer server.Close()
	client := NewClient("wx-app", "server-secret")
	client.tokenURL = server.URL
	external, err := client.Exchange(context.Background(), "one-time-code")
	if err != nil || external.Provider != "wechat" || external.Subject != "openid-123" || external.AppID != "wx-app" {
		t.Fatalf("exchange: %+v %v", external, err)
	}
}
func TestExchangeRejectsWeChatErrorsAndIncompleteResponses(t *testing.T) {
	for _, body := range []string{`{"errcode":40029,"errmsg":"invalid code"}`, `{"access_token":"token"}`, `{"openid":"user"}`, `not json`} {
		t.Run(body, func(t *testing.T) {
			s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(body)) }))
			defer s.Close()
			client := NewClient("wx-app", "secret")
			client.tokenURL = s.URL
			if _, err := client.Exchange(context.Background(), "code"); !errors.Is(err, identity.ErrProvider) {
				t.Fatalf("accepted invalid provider response: %v", err)
			}
		})
	}
}
func TestExchangeDoesNotFollowRedirectWithSecret(t *testing.T) {
	var reached bool
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { reached = true }))
	defer target.Close()
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, target.URL, 302) }))
	defer source.Close()
	c := NewClient("app", "secret")
	c.tokenURL = source.URL
	if _, err := c.Exchange(context.Background(), "code"); !errors.Is(err, identity.ErrProvider) {
		t.Fatal(err)
	}
	if reached {
		t.Fatal("followed provider redirect")
	}
}
