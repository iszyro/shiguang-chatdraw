package httpapi

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"net/http"
	"sync"
	"time"

	"shiguang-chatdraw/internal/domain/draw"
)

const previewLinkTTL = time.Hour
const previewLinkCapacity = 128
const previewLinkMaxBytes = 32 << 20

type previewSnapshot struct {
	html    string
	expires time.Time
}

// Snapshots are temporary, immutable, and never written to campaign storage.
type previewShareStore struct {
	mu    sync.Mutex
	items map[string]previewSnapshot
	bytes int
}

func (s *previewShareStore) put(html string, now time.Time) (string, time.Time, error) {
	var random [32]byte
	if _, err := rand.Read(random[:]); err != nil {
		return "", time.Time{}, err
	}
	token := base64.RawURLEncoding.EncodeToString(random[:])
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.items == nil {
		s.items = make(map[string]previewSnapshot)
	}
	for id, item := range s.items {
		if !now.Before(item.expires) {
			s.bytes -= len(item.html)
			delete(s.items, id)
		}
	}
	if len(s.items) >= previewLinkCapacity || s.bytes+len(html) > previewLinkMaxBytes {
		return "", time.Time{}, draw.ErrBusy
	}
	expires := now.Add(previewLinkTTL)
	s.items[token] = previewSnapshot{html: html, expires: expires}
	s.bytes += len(html)
	return token, expires, nil
}

func (s *previewShareStore) get(token string, now time.Time) (string, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	item, ok := s.items[token]
	if !ok {
		return "", http.StatusNotFound
	}
	if !now.Before(item.expires) {
		delete(s.items, token)
		s.bytes -= len(item.html)
		return "", http.StatusGone
	}
	return item.html, http.StatusOK
}

func (a *API) createPreviewLink(w http.ResponseWriter, r *http.Request) error {
	var input templatePreviewInput
	if err := decode(w, r, &input); err != nil {
		return err
	}
	html, err := renderTemplatePreview(input)
	if err != nil {
		return err
	}
	token, expires, err := a.previewShares.put(html, time.Now())
	if err != nil {
		if errors.Is(err, draw.ErrBusy) {
			writeError(w, http.StatusServiceUnavailable, "preview_capacity", "临时预览数量较多，请稍后重试")
			return nil
		}
		return err
	}
	respond(w, http.StatusCreated, map[string]any{"url": "/api/previews/" + token, "expires_at": expires})
	return nil
}

func (a *API) openPreviewLink(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	html, status := a.previewShares.get(r.PathValue("token"), time.Now())
	if status != http.StatusOK {
		http.Error(w, "临时预览已过期或不存在，请重新生成预览链接。", status)
		return nil
	}
	// The unguessable link grants only a sandboxed simulation. Never expose admin
	// credentials or allow a custom template to access live APIs or origin storage.
	w.Header().Set("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-modals; default-src 'none'; script-src 'self' https: http: 'unsafe-inline'; style-src 'self' https: http: 'unsafe-inline'; img-src 'self' https: http: data: blob:; font-src 'self' https: http: data:; connect-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, err := w.Write([]byte(html))
	return err
}
