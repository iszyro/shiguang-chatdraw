package webui

import (
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var campaignPath = regexp.MustCompile(`(?i)^/h5/campaigns/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/?$`)

// New keeps the public H5 application separate from the admin bundle.
func New(directory string) http.Handler {
	files := http.FileServer(http.Dir(directory))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
		if strings.HasPrefix(r.URL.Path, "/h5/") && (strings.HasSuffix(r.URL.Path, ".js") || strings.HasSuffix(r.URL.Path, ".css")) {
			w.Header().Set("Cache-Control", "no-cache")
		}
		if r.URL.Path == "/h5" || r.URL.Path == "/h5/" || r.URL.Path == "/h5/index.html" || campaignPath.MatchString(r.URL.Path) {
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
