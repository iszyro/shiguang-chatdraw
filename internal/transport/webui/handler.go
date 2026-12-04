package webui

import (
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var campaignPath = regexp.MustCompile(`(?i)^/h5/campaigns/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\.html)?/?$`)

const campaignPolicy = "default-src 'self' https: http:; script-src 'self' https: http: 'unsafe-inline'; style-src 'self' https: http: 'unsafe-inline'; img-src 'self' https: http: data: blob:; font-src 'self' https: http: data:; connect-src 'self' https: http:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"

// New keeps public H5 pages separate from the admin bundle and its script policy.
func New(directory string) http.Handler {
	files := http.FileServer(http.Dir(directory))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' http: https: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
		if r.URL.Path == "/h5/preview" {
			w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self' https: http: 'unsafe-inline'; style-src 'self' https: http: 'unsafe-inline'; img-src 'self' https: http: data: blob:; font-src 'self' https: http: data:; connect-src 'none'; frame-ancestors 'self'; base-uri 'self'; form-action 'none'")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.Write([]byte(`<!doctype html><html><head><meta charset="UTF-8"></head><body><script>
            addEventListener('message', e => { if (e.source === parent && e.data?.type === 'chatdraw-preview' && typeof e.data.html === 'string') { document.open(); document.write(e.data.html); document.close(); } });
            parent.postMessage({type:'chatdraw-preview-ready'}, '*');
            </script></body></html>`))
			return
		}
		if match := campaignPath.FindStringSubmatch(r.URL.Path); match != nil {
			file, err := os.Open(filepath.Join(directory, "h5", "campaigns", strings.ToLower(match[1])+".html"))
			if err != nil {
				if os.IsNotExist(err) {
					http.NotFound(w, r)
				} else {
					http.Error(w, "页面暂不可用", http.StatusServiceUnavailable)
				}
				return
			}
			defer file.Close()
			info, err := file.Stat()
			if err != nil {
				http.Error(w, "页面暂不可用", http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Content-Security-Policy", campaignPolicy)
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			if r.URL.Query().Get("download") == "1" {
				w.Header().Set("Content-Disposition", `attachment; filename="campaign-`+strings.ToLower(match[1])+`.html"`)
			}
			http.ServeContent(w, r, "campaign.html", info.ModTime(), file)
			return
		}
		// Only canonical campaign URLs and completed .html files are public.
		if strings.HasPrefix(r.URL.Path, "/h5/campaigns/") {
			http.NotFound(w, r)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/h5/") && (strings.HasSuffix(r.URL.Path, ".js") || strings.HasSuffix(r.URL.Path, ".css")) {
			w.Header().Set("Cache-Control", "no-cache")
		}
		if r.URL.Path == "/h5" || r.URL.Path == "/h5/" || r.URL.Path == "/h5/index.html" {
			w.Header().Set("Cache-Control", "no-cache")
			file, err := os.Open(filepath.Join(directory, "h5", "index.html"))
			if err != nil {
				http.NotFound(w, r)
				return
			}
			defer file.Close()
			info, err := file.Stat()
			if err != nil {
				http.NotFound(w, r)
				return
			}
			http.ServeContent(w, r, "index.html", info.ModTime(), file)
			return
		}
		if r.URL.Path == "/" {
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFile(w, r, filepath.Join(directory, "index.html"))
			return
		}
		files.ServeHTTP(w, r)
	})
}
