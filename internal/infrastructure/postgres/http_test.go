package postgres

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/domain/identity"
	"shiguang-chatdraw/internal/transport/httpapi"
)

func TestHTTPAuthenticationIdempotencyAndPrivacy(t *testing.T) {
	s := testStore(t)
	c := newCampaign(t, s, draw.Instant, 10, 1)
	const key = "test-admin-key-at-least-24-bytes"
	auth, err := httpapi.NewAuth(s, nil, httpapi.AuthConfig{DevLogin: true})
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(httpapi.NewWithAuth(application.Service{Store: s}, key, auth))
	users := map[string]identity.User{}
	cookies := map[string]*http.Cookie{}
	for _, name := range []string{"user-a", "user-b", "new-user"} {
		user, token, _, err := (application.AuthService{Store: s}).SignIn(context.Background(), identity.ExternalIdentity{Provider: "development", AppID: "local", Subject: name, DisplayName: name})
		if err != nil {
			t.Fatal(err)
		}
		users[name] = user
		cookies[name] = &http.Cookie{Name: "shiguang_chatdraw_session", Value: token}
	}
	defer server.Close()
	call := func(method, path, user, idem, token string, body []byte) (int, map[string]any) {
		t.Helper()
		r, e := http.NewRequest(method, server.URL+path, bytes.NewReader(body))
		if e != nil {
			t.Fatal(e)
		}
		if user != "" {
			r.AddCookie(cookies[user])
		}
		if idem != "" {
			r.Header.Set("Idempotency-Key", idem)
		}
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		response, e := server.Client().Do(r)
		if e != nil {
			t.Fatal(e)
		}
		defer response.Body.Close()
		raw, e := io.ReadAll(response.Body)
		if e != nil {
			t.Fatal(e)
		}
		var out map[string]any
		if e = json.Unmarshal(raw, &out); e != nil {
			t.Fatalf("not json: %s", raw)
		}
		return response.StatusCode, out
	}
	if code, _ := call("GET", "/api/admin/overview", "", "", "", nil); code != 401 {
		t.Fatalf("unauth admin %d", code)
	}
	path := "/api/v1/campaigns/" + c.ID + "/draw"
	if code, _ := call("POST", path, "", "key", "", nil); code != 401 {
		t.Fatalf("missing session %d", code)
	}
	if code, _ := call("POST", path, "user-a", "", "", nil); code != 400 {
		t.Fatalf("missing idempotency %d", code)
	}
	code, result := call("POST", path, "user-a", "key", "", nil)
	if code != 200 || result["status"] != "won" {
		t.Fatalf("draw %d %+v", code, result)
	}
	code, replay := call("POST", strings.Replace(path, c.ID, strings.ToUpper(c.ID), 1), "user-a", "key", "", nil)
	if code != 200 || replay["id"] != result["id"] {
		t.Fatal("HTTP replay not idempotent")
	}
	if code, _ := call("POST", path, "user-a", "second", "", nil); code != 409 {
		t.Fatalf("quota bypass %d", code)
	}
	if code, _ := call("POST", path, "user-b", "key", "", nil); code != 200 {
		t.Fatalf("cross-user key collision %d", code)
	}
	code, own := call("GET", "/api/v1/me/records", "user-a", "", "", nil)
	if code != 200 || own["total"] != float64(1) {
		t.Fatalf("privacy violation %d %+v", code, own)
	}
	for _, item := range own["items"].([]any) {
		if item.(map[string]any)["user_id"] != users["user-a"].ID {
			t.Fatal("leaked another user record")
		}
	}
	if code, _ := call("GET", "/api/admin/records?limit=101", "", "", key, nil); code != 400 {
		t.Fatalf("unbounded pagination %d", code)
	}
	if code, _ := call("GET", "/api/admin/campaigns/not-a-uuid", "", "", key, nil); code != 400 {
		t.Fatalf("invalid id %d", code)
	}
	for _, endpoint := range []string{"/api/admin/overview", "/api/admin/campaigns", "/api/admin/audits"} {
		if code, _ := call("GET", endpoint, "", "", key, nil); code != 200 {
			t.Fatalf("query %s: %d", endpoint, code)
		}
	}
	if e := (application.Service{Store: s}).Transition(context.Background(), c.ID, "pause", "test"); e != nil {
		t.Fatal(e)
	}
	if code, _ := call("POST", path, "new-user", "key", "", nil); code != 409 {
		t.Fatalf("paused draw %d", code)
	}
}
