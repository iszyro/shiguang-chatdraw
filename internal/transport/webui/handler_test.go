package webui

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPublicH5RoutesNeverServeAdminAndKeepStrictCSP(t *testing.T) {
	dir := t.TempDir()
	h5 := filepath.Join(dir, "h5")
	if err := os.MkdirAll(h5, 0700); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{filepath.Join(dir, "index.html"): "ADMIN_BOOTSTRAP", filepath.Join(h5, "index.html"): "H5_C_APPLICATION", filepath.Join(h5, "app.js"): "console.log('loaded')"} {
		if err := os.WriteFile(name, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	server := httptest.NewServer(New(dir))
	defer server.Close()
	for _, path := range []string{"/h5", "/h5/", "/h5/index.html", "/h5/campaigns/544925a7-e810-48bd-ae07-984a754ab552"} {
		response, err := server.Client().Get(server.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(response.Body)
		response.Body.Close()
		if response.StatusCode != 200 || string(body) != "H5_C_APPLICATION" {
			t.Fatalf("%s opened wrong app: %d %s", path, response.StatusCode, body)
		}
		policy := response.Header.Get("Content-Security-Policy")
		if !strings.Contains(policy, "frame-ancestors 'none'") || !strings.Contains(policy, "script-src 'self';") || strings.Contains(policy, "script-src 'self' 'unsafe-inline'") {
			t.Fatalf("unsafe H5 policy: %s", policy)
		}
	}
	response, err := server.Client().Get(server.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if string(body) != "ADMIN_BOOTSTRAP" {
		t.Fatal("admin route changed")
	}
	response, err = server.Client().Get(server.URL + "/h5/app.js")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 200 || !strings.Contains(response.Header.Get("Content-Type"), "javascript") {
		t.Fatal("H5 runtime not executable")
	}
	response, err = server.Client().Get(server.URL + "/h5/campaigns/544925a7-e810-48bd-ae07-984a754ab552?tab=records")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.Request.URL.Path != "/h5/campaigns/544925a7-e810-48bd-ae07-984a754ab552" || response.Request.URL.Query().Get("tab") != "records" {
		t.Fatal("lost public deep link")
	}
}
func TestStaticRoutesDoNotHideMissingFilesOrAcceptWrites(t *testing.T) {
	handler := New(t.TempDir())
	for method, want := range map[string]int{http.MethodGet: 404, http.MethodPost: 405} {
		request := httptest.NewRequest(method, "/missing.js", nil)
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		if recorder.Code != want {
			t.Fatalf("%s: %d", method, recorder.Code)
		}
	}
}
