package httpapi

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/identity"
)

type memoryAuthStore struct {
	mu       sync.Mutex
	states   map[string]identity.OAuthState
	sessions map[string]identity.User
}

func newMemoryAuthStore() *memoryAuthStore {
	return &memoryAuthStore{states: map[string]identity.OAuthState{}, sessions: map[string]identity.User{}}
}
func (s *memoryAuthStore) CreateOAuthState(_ context.Context, hash string, state identity.OAuthState) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.states[hash] = state
	return nil
}
func (s *memoryAuthStore) ConsumeOAuthState(_ context.Context, hash string) (identity.OAuthState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.states[hash]
	if !ok || !v.ExpiresAt.After(time.Now()) {
		return v, identity.ErrInvalidState
	}
	delete(s.states, hash)
	return v, nil
}
func (s *memoryAuthStore) SignIn(_ context.Context, e identity.ExternalIdentity, hash string, _ time.Time) (identity.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u := identity.User{ID: "544925a7-e810-48bd-ae07-984a754ab552", DisplayName: e.DisplayName, Provider: e.Provider}
	s.sessions[hash] = u
	return u, nil
}
func (s *memoryAuthStore) SessionUser(_ context.Context, hash string) (identity.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.sessions[hash]
	if !ok {
		return u, identity.ErrUnauthenticated
	}
	return u, nil
}
func (s *memoryAuthStore) DeleteSession(_ context.Context, hash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.sessions, hash)
	return nil
}

type fakeWeChatProvider struct{ calls int }

func (p *fakeWeChatProvider) Exchange(_ context.Context, code string) (identity.ExternalIdentity, error) {
	p.calls++
	if code != "valid-code" {
		return identity.ExternalIdentity{}, identity.ErrProvider
	}
	return identity.ExternalIdentity{Provider: "wechat", AppID: "wx-test", Subject: "openid-test", DisplayName: "微信用户"}, nil
}

func authTestServer(t *testing.T, cfg AuthConfig) (*httptest.Server, *http.Client, *memoryAuthStore, *fakeWeChatProvider) {
	t.Helper()
	store := newMemoryAuthStore()
	provider := &fakeWeChatProvider{}
	auth, err := NewAuth(store, provider, cfg)
	if err != nil {
		t.Fatal(err)
	}
	s := httptest.NewServer(NewWithAuth(application.Service{}, "test-admin-key-at-least-24-bytes", auth))
	t.Cleanup(s.Close)
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return s, client, store, provider
}
func requestAuth(t *testing.T, client *http.Client, method, address, body, origin string) *http.Response {
	t.Helper()
	r, err := http.NewRequest(method, address, bytes.NewBufferString(body))
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	response, err := client.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { response.Body.Close() })
	return response
}
func TestWeChatCallbackBrowserBindingReplayAndLogout(t *testing.T) {
	cfg := AuthConfig{AppID: "wx-test", AppSecret: "private-secret"}
	server, client, store, provider := authTestServer(t, cfg)
	response := requestAuth(t, client, "GET", server.URL+"/api/auth/wechat/start?return_to="+url.QueryEscape("/h5/campaigns/544925a7-e810-48bd-ae07-984a754ab552"), "", "")
	if response.StatusCode != 302 {
		t.Fatal(response.StatusCode)
	}
	location, err := url.Parse(response.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	if got := location.Query().Get("redirect_uri"); got != server.URL+"/api/auth/wechat/callback" {
		t.Fatalf("wrong callback: %s", got)
	}
	state := location.Query().Get("state")
	if len(state) != 43 || location.Host != "open.weixin.qq.com" || location.Query().Get("scope") != "snsapi_base" || strings.Contains(location.String(), cfg.AppSecret) {
		t.Fatalf("bad authorization redirect: %s", location.Host)
	}
	// A different browser with a stolen state parameter must not consume it.
	other := &http.Client{CheckRedirect: client.CheckRedirect}
	invalid := requestAuth(t, other, "GET", server.URL+"/api/auth/wechat/callback?code=valid-code&state="+state, "", "")
	if invalid.StatusCode != 303 || !strings.Contains(invalid.Header.Get("Location"), "invalid_state") || provider.calls != 0 {
		t.Fatal("unbound callback accepted")
	}
	response = requestAuth(t, client, "GET", server.URL+"/api/auth/wechat/callback?code=valid-code&state="+state, "", "")
	if response.StatusCode != 303 || !strings.HasPrefix(response.Header.Get("Location"), "/h5/campaigns/") {
		t.Fatalf("callback %d %s", response.StatusCode, response.Header.Get("Location"))
	}
	var raw string
	for _, c := range response.Cookies() {
		if c.Name == sessionCookieName {
			raw = c.Value
			if !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Path != "/api" {
				t.Fatal("unsafe session cookie")
			}
		}
	}
	if raw == "" || len(store.sessions) != 1 {
		t.Fatal("missing session")
	}
	if _, ok := store.sessions[raw]; ok {
		t.Fatal("raw token persisted")
	}
	replay := requestAuth(t, client, "GET", server.URL+"/api/auth/wechat/callback?code=valid-code&state="+state, "", "")
	if replay.StatusCode != 303 || !strings.Contains(replay.Header.Get("Location"), "invalid_state") || provider.calls != 1 {
		t.Fatal("callback replay accepted")
	}
	me := requestAuth(t, client, "GET", server.URL+"/api/auth/me", "", "")
	if me.StatusCode != 200 {
		t.Fatal(me.StatusCode)
	}
	var user identity.User
	if err = json.NewDecoder(me.Body).Decode(&user); err != nil || user.Provider != "wechat" {
		t.Fatal(err)
	}
	rejected := requestAuth(t, client, "POST", server.URL+"/api/auth/logout", "", "http://evil.test")
	if rejected.StatusCode != 403 {
		t.Fatal("cross-origin logout allowed")
	}
	logout := requestAuth(t, client, "POST", server.URL+"/api/auth/logout", "", server.URL)
	if logout.StatusCode != 200 {
		t.Fatal(logout.StatusCode)
	}
	if me = requestAuth(t, client, "GET", server.URL+"/api/auth/me", "", ""); me.StatusCode != 401 {
		t.Fatal("logout did not revoke session")
	}
}
func TestDevelopmentLoginOptInAndHeaderSpoofing(t *testing.T) {
	server, client, _, _ := authTestServer(t, AuthConfig{})
	if r := requestAuth(t, client, "POST", server.URL+"/api/auth/dev-login", `{"user_id":"local"}`, ""); r.StatusCode != 404 {
		t.Fatal("development login enabled by default")
	}
	server, client, _, _ = authTestServer(t, AuthConfig{DevLogin: true})
	bad := requestAuth(t, client, "POST", server.URL+"/api/auth/dev-login", `{"user_id":"local"}`, "http://evil.test")
	if bad.StatusCode != 403 {
		t.Fatal("cross-origin dev login allowed")
	}
	good := requestAuth(t, client, "POST", server.URL+"/api/auth/dev-login", `{"user_id":"local"}`, server.URL)
	if good.StatusCode != 200 {
		t.Fatal(good.StatusCode)
	}
	u, _ := url.Parse(server.URL)
	client.Jar.SetCookies(u, []*http.Cookie{{Name: sessionCookieName, Value: "", Path: "/api", MaxAge: -1}})
	req, _ := http.NewRequest("GET", server.URL+"/api/auth/me", nil)
	req.Header.Set("X-User-ID", "impersonate-user")
	r, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	if r.StatusCode != 401 {
		t.Fatal("identity header authenticated without a session")
	}
}
func TestSafeReturnToAndConfigValidation(t *testing.T) {
	for _, input := range []string{"https://evil.test", "//evil.test", "/admin", "/h5/../../admin", "/h5\\evil", "/h5/%2e%2e/admin"} {
		if got := safeReturnTo(input); got != "/h5" {
			t.Errorf("unsafe return %q became %q", input, got)
		}
	}
	if got := safeReturnTo("/h5/campaigns/test?tab=records"); got != "/h5/campaigns/test?tab=records" {
		t.Fatal(got)
	}
	for _, cfg := range []AuthConfig{{AppID: "app"}, {AppSecret: "secret"}} {
		if err := cfg.Validate(); err == nil {
			t.Fatalf("invalid config accepted: %+v", cfg)
		}
	}
	cfg, err := ConfigFromEnvironment(func(k string) string {
		if k == "WECHAT_APP_ID" {
			return "app"
		}
		if k == "WECHAT_APP_SECRET" {
			return "secret"
		}
		return ""
	})
	if err != nil || cfg.AppID != "app" || cfg.DevLogin {
		t.Fatal("unexpected WeChat configuration", err)
	}
	if _, err = ConfigFromEnvironment(func(k string) string {
		if k == "AUTH_DEV_LOGIN" {
			return "maybe"
		}
		return ""
	}); err == nil {
		t.Fatal("invalid boolean accepted")
	}
}

func TestAuthenticationUsesCurrentSite(t *testing.T) {
	for _, tt := range []struct {
		name, host, remote, forwarded string
		tls, secure                   bool
		origin                        string
	}{
		{name: "backend LAN", host: "10.10.10.24:28080", remote: "10.10.10.10:12345", origin: "http://10.10.10.24:28080"},
		{name: "Vite development", host: "10.10.10.24:5173", remote: "127.0.0.1:12345", origin: "http://10.10.10.24:5173"},
		{name: "direct TLS", host: "shiguang-chatdraw.example", remote: "10.10.10.10:12345", tls: true, secure: true, origin: "https://shiguang-chatdraw.example"},
		{name: "local TLS proxy", host: "shiguang-chatdraw.example", remote: "[::1]:12345", forwarded: "https", secure: true, origin: "https://shiguang-chatdraw.example"},
		{name: "untrusted forwarded scheme", host: "10.10.10.24:28080", remote: "10.10.10.10:12345", forwarded: "https", origin: "http://10.10.10.24:28080"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			auth, err := NewAuth(newMemoryAuthStore(), &fakeWeChatProvider{}, AuthConfig{AppID: "wx-test", AppSecret: "private-secret"})
			if err != nil {
				t.Fatal(err)
			}
			r := httptest.NewRequest("GET", tt.origin+"/api/auth/wechat/start", nil)
			r.Host = tt.host
			r.RemoteAddr = tt.remote
			if tt.tls {
				r.TLS = &tls.ConnectionState{}
			} else {
				r.TLS = nil
			}
			r.Header.Set("X-Forwarded-Proto", tt.forwarded)
			r.Header.Set("X-Forwarded-Host", "evil.test")
			w := httptest.NewRecorder()
			auth.start(w, r)
			location, err := url.Parse(w.Header().Get("Location"))
			if err != nil {
				t.Fatal(err)
			}
			if got := location.Query().Get("redirect_uri"); got != tt.origin+"/api/auth/wechat/callback" {
				t.Fatalf("callback=%s", got)
			}
			cookies := w.Result().Cookies()
			if len(cookies) != 1 || cookies[0].Secure != tt.secure {
				t.Fatal("wrong OAuth cookie security", cookies)
			}
			session := httptest.NewRecorder()
			auth.setSession(session, r, "session", time.Now().Add(time.Hour))
			cookies = session.Result().Cookies()
			if len(cookies) != 1 || cookies[0].Secure != tt.secure {
				t.Fatal("wrong session cookie security")
			}
			r.Header.Set("Origin", tt.origin)
			if !auth.originAllowed(r) {
				t.Fatal("same-site origin rejected")
			}
			for _, origin := range []string{"http://evil.test", "null", tt.origin + ".evil.test"} {
				r.Header.Set("Origin", origin)
				if auth.originAllowed(r) {
					t.Fatalf("cross-site origin accepted: %s", origin)
				}
			}
		})
	}
}

// Identity headers must neither authenticate anonymous requests nor override a session.
func TestUserIdentityRequiresSession(t *testing.T) {
	const campaign = "544925a7-e810-48bd-ae07-984a754ab552"
	for _, withAuth := range []bool{false, true} {
		var auth *Auth
		if withAuth {
			var err error
			auth, err = NewAuth(newMemoryAuthStore(), nil, AuthConfig{})
			if err != nil {
				t.Fatal(err)
			}
		}
		handler := NewWithAuth(application.Service{}, "test-admin-key-at-least-24-bytes", auth)
		for _, endpoint := range []struct{ method, path string }{
			{"GET", "/api/v1/me/records"},
			{"POST", "/api/v1/campaigns/" + campaign + "/draw"},
			{"POST", "/api/v1/campaigns/" + campaign + "/entries"},
		} {
			r := httptest.NewRequest(endpoint.method, endpoint.path, nil)
			r.Header.Set("X-User-ID", "impersonate-user")
			r.Header.Set("Idempotency-Key", "test-key")
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != http.StatusUnauthorized {
				t.Fatalf("auth=%v %s: got HTTP %d", withAuth, endpoint.path, w.Code)
			}
		}
	}
	server, client, _, _ := authTestServer(t, AuthConfig{DevLogin: true})
	login := requestAuth(t, client, "POST", server.URL+"/api/auth/dev-login", `{"user_id":"local"}`, "")
	if login.StatusCode != http.StatusOK {
		t.Fatal(login.StatusCode)
	}
	r, _ := http.NewRequest("GET", server.URL+"/api/auth/me", nil)
	r.Header.Set("X-User-ID", "impersonate-user")
	response, err := client.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var user identity.User
	if err = json.NewDecoder(response.Body).Decode(&user); err != nil || response.StatusCode != http.StatusOK || user.Provider != "development" || user.ID == "impersonate-user" {
		t.Fatalf("session identity overridden: %+v, %v", user, err)
	}
}
