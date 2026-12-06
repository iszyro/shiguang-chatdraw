package httpapi

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
)

type API struct {
	service       application.Service
	adminHash     [32]byte
	auth          *Auth
	designer      application.Designer
	previewShares previewShareStore
}

func New(service application.Service, adminKey string) http.Handler {
	return NewWithAuth(service, adminKey, nil)
}

func NewWithAuth(service application.Service, adminKey string, auth *Auth) http.Handler {
	return NewWithDesigner(service, adminKey, auth, nil)
}

func NewWithDesigner(service application.Service, adminKey string, auth *Auth, designer application.Designer) http.Handler {
	a := &API{service: service, adminHash: sha256.Sum256([]byte(adminKey)), auth: auth, designer: designer}
	mux := http.NewServeMux()
	if auth != nil {
		auth.routes(mux)
	}
	mux.HandleFunc("POST /api/admin/templates/design/providers/{provider}/healthz", a.admin(a.testDesignProvider))
	mux.HandleFunc("PUT /api/admin/templates/design/providers/{provider}", a.admin(a.updateDesignProvider))
	mux.HandleFunc("GET /api/admin/templates/design/providers", a.admin(a.designProviders))
	mux.HandleFunc("POST /api/admin/templates/design", a.admin(a.designTemplate))
	mux.HandleFunc("POST /api/admin/templates/design/{id}/messages", a.admin(a.steerDesign))
	mux.HandleFunc("GET /api/admin/templates/default", a.admin(a.defaultTemplate))
	mux.HandleFunc("POST /api/admin/templates/preview", a.admin(a.previewTemplate))
	mux.HandleFunc("POST /api/admin/templates/preview-links", a.admin(a.createPreviewLink))
	mux.HandleFunc("GET /api/previews/{token}", a.handle(a.openPreviewLink))
	mux.HandleFunc("GET /api/admin/overview", a.admin(a.overview))
	mux.HandleFunc("GET /api/admin/campaigns", a.admin(a.campaigns))
	mux.HandleFunc("POST /api/admin/campaigns", a.admin(a.save))
	mux.HandleFunc("GET /api/admin/campaigns/{id}", a.admin(a.getAdmin))
	mux.HandleFunc("PUT /api/admin/campaigns/{id}", a.admin(a.save))
	mux.HandleFunc("POST /api/admin/campaigns/{id}/{action}", a.admin(a.transition))
	mux.HandleFunc("GET /api/admin/records/{id}", a.admin(a.recordAdmin))
	mux.HandleFunc("GET /api/v1/me/records/{id}", a.handle(a.recordUser))
	mux.HandleFunc("GET /api/admin/records", a.admin(a.recordsAdmin))
	mux.HandleFunc("POST /api/admin/records/{id}/claim", a.admin(a.claim))
	mux.HandleFunc("POST /api/admin/records/{id}/fulfillment", a.admin(a.fulfillmentAdmin))
	mux.HandleFunc("PUT /api/admin/campaigns/{id}/prize-instructions", a.admin(a.prizeInstructions))
	mux.HandleFunc("POST /api/v1/me/records/{id}/claim", a.handle(a.fulfillmentUser))
	mux.HandleFunc("GET /api/admin/audits", a.admin(a.audits))
	mux.HandleFunc("GET /api/v1/campaigns/{id}", a.handle(a.getPublic))
	mux.HandleFunc("GET /api/v1/campaigns", a.handle(a.publicCampaigns))
	mux.HandleFunc("GET /api/v1/campaigns/{id}/me", a.handle(a.participationStatus))
	mux.HandleFunc("POST /api/v1/campaigns/{id}/draw", a.user(draw.Instant))
	mux.HandleFunc("POST /api/v1/campaigns/{id}/entries", a.user(draw.Scheduled))
	mux.HandleFunc("GET /api/v1/me/records", a.handle(a.recordsUser))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		defer func() {
			if v := recover(); v != nil {
				slog.Error("http panic", "error", fmt.Sprint(v))
				writeError(w, http.StatusInternalServerError, "internal_error", "服务暂不可用")
			}
		}()
		timeout := 12 * time.Second
		if r.Method == http.MethodPost && r.URL.Path == "/api/admin/templates/design" {
			timeout = 3 * time.Minute
		}
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()
		mux.ServeHTTP(w, r.WithContext(ctx))
	})
}

type endpoint func(http.ResponseWriter, *http.Request) error

func (a *API) handle(fn endpoint) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if id := r.PathValue("id"); id != "" && !uuidPattern.MatchString(id) {
			writeError(w, 400, "invalid_input", "ID 格式不合法")
			return
		}
		if id := r.PathValue("id"); id != "" {
			r.SetPathValue("id", strings.ToLower(id))
		}
		if err := fn(w, r); err != nil {
			a.respondError(w, err)
		}
	}
}
func (a *API) admin(fn endpoint) http.HandlerFunc {
	return a.handle(func(w http.ResponseWriter, r *http.Request) error {
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		hash := sha256.Sum256([]byte(token))
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") || subtle.ConstantTimeCompare(hash[:], a.adminHash[:]) != 1 {
			writeError(w, 401, "unauthorized", "请输入有效的管理密钥")
			return nil
		}
		return fn(w, r)
	})
}

var uuidPattern = regexp.MustCompile(`^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$`)

func decode(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return fmt.Errorf("%w: JSON 请求格式不合法", draw.ErrInvalid)
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return fmt.Errorf("%w: 只允许一个 JSON 对象", draw.ErrInvalid)
	}
	return nil
}
func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func writeError(w http.ResponseWriter, status int, code, message string) {
	respond(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}
func (a *API) respondError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, draw.ErrNotFound):
		writeError(w, 404, "not_found", "记录不存在")
	case errors.Is(err, draw.ErrInvalid):
		writeError(w, 400, "invalid_input", err.Error())
	case errors.Is(err, draw.ErrClosed):
		writeError(w, 409, "campaign_closed", "活动尚未开始、已暂停或已结束")
	case errors.Is(err, draw.ErrLimit):
		writeError(w, 409, "participation_limit", "已达到本活动的参与次数上限")
	case errors.Is(err, draw.ErrConflict):
		writeError(w, 409, "record_changed", "领奖资料或交付状态已更新，请重新核对后操作")
	case errors.Is(err, draw.ErrState):
		writeError(w, 409, "invalid_state", "当前状态不允许此操作；已发布的规则不可修改")
	case errors.Is(err, draw.ErrBusy), errors.Is(err, context.DeadlineExceeded):
		w.Header().Set("Retry-After", "1")
		writeError(w, 503, "retryable", "服务繁忙，请使用原 Idempotency-Key 重试")
	default:
		var pgerr *pgconn.PgError
		if errors.As(err, &pgerr) && (pgerr.Code == "22P02" || pgerr.Code == "22001") {
			writeError(w, 400, "invalid_input", "字段格式不合法")
			return
		}
		slog.Error("api error", "error", err)
		writeError(w, 500, "internal_error", "服务暂不可用")
	}
}
func filter(r *http.Request) (application.Filter, error) {
	q := r.URL.Query()
	f := application.Filter{CampaignID: q.Get("campaign_id"), Status: q.Get("status"), Search: q.Get("search"), FulfillmentStatus: q.Get("fulfillment_status"), Limit: 20}
	if f.CampaignID != "" && !uuidPattern.MatchString(f.CampaignID) {
		return f, draw.ErrInvalid
	}
	f.CampaignID = strings.ToLower(f.CampaignID)
	if len(f.Search) > 200 {
		return f, draw.ErrInvalid
	}
	var err error
	if q.Has("limit") {
		f.Limit, err = strconv.Atoi(q.Get("limit"))
		if err != nil || f.Limit < 1 || f.Limit > 100 {
			return f, draw.ErrInvalid
		}
	}
	if q.Has("offset") {
		f.Offset, err = strconv.Atoi(q.Get("offset"))
		if err != nil || f.Offset < 0 || f.Offset > 1_000_000 {
			return f, draw.ErrInvalid
		}
	}
	return f, nil
}
func (a *API) overview(w http.ResponseWriter, r *http.Request) error {
	v, e := a.service.Overview(r.Context())
	if e == nil {
		respond(w, 200, v)
	}
	return e
}
func (a *API) campaigns(w http.ResponseWriter, r *http.Request) error {
	f, e := filter(r)
	if e != nil {
		return e
	}
	v, e := a.service.Campaigns(r.Context(), f)
	if e == nil {
		respond(w, 200, v)
	}
	return e
}
func (a *API) getAdmin(w http.ResponseWriter, r *http.Request) error {
	v, e := a.service.GetCampaign(r.Context(), r.PathValue("id"))
	if e == nil {
		respond(w, 200, v)
	}
	return e
}
func (a *API) getPublic(w http.ResponseWriter, r *http.Request) error {
	v, e := a.service.PublicCampaign(r.Context(), r.PathValue("id"))
	if e != nil {
		return e
	}
	respond(w, 200, v)
	return nil
}
func (a *API) save(w http.ResponseWriter, r *http.Request) error {
	var c draw.Campaign
	if e := decode(w, r, &c); e != nil {
		return e
	}
	update := r.Method == http.MethodPut
	c.ID = r.PathValue("id")
	v, e := a.service.Save(r.Context(), c, "admin", update)
	if e == nil {
		status := 201
		if update {
			status = 200
		}
		respond(w, status, v)
	}
	return e
}
func (a *API) transition(w http.ResponseWriter, r *http.Request) error {
	e := a.service.Transition(r.Context(), r.PathValue("id"), r.PathValue("action"), "admin")
	if e == nil {
		respond(w, 200, map[string]bool{"ok": true})
	}
	return e
}
func (a *API) user(mode draw.Mode) http.HandlerFunc {
	return a.handle(func(w http.ResponseWriter, r *http.Request) error {
		u, ok := a.userID(w, r)
		if !ok {
			return nil
		}
		v, e := a.service.Participate(r.Context(), r.PathValue("id"), u, r.Header.Get("Idempotency-Key"), mode)
		if e == nil {
			respond(w, 200, v)
		}
		return e
	})
}
func (a *API) recordsAdmin(w http.ResponseWriter, r *http.Request) error { return a.records(w, r, "") }
func (a *API) recordsUser(w http.ResponseWriter, r *http.Request) error {
	u, ok := a.userID(w, r)
	if !ok {
		return nil
	}
	return a.records(w, r, u)
}

func (a *API) publicCampaigns(w http.ResponseWriter, r *http.Request) error {
	f, err := filter(r)
	if err != nil {
		return err
	}
	f.PublicOnly = true
	page, err := a.service.Campaigns(r.Context(), f)
	if err == nil {
		respond(w, 200, page)
	}
	return err
}

func (a *API) participationStatus(w http.ResponseWriter, r *http.Request) error {
	user, ok := a.userID(w, r)
	if !ok {
		return nil
	}
	status, err := a.service.ParticipationStatus(r.Context(), r.PathValue("id"), user)
	if err != nil {
		return err
	}
	respond(w, 200, status)
	return nil
}
func (a *API) records(w http.ResponseWriter, r *http.Request, user string) error {
	f, e := filter(r)
	if e != nil {
		return e
	}
	v, e := a.service.Records(r.Context(), f, user)
	if e == nil {
		respond(w, 200, v)
	}
	return e
}
func (a *API) claim(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedRevision *int64 `json:"expected_revision"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	e := a.service.Claim(r.Context(), r.PathValue("id"), "admin", input.ExpectedRevision)
	if e == nil {
		respond(w, 200, map[string]bool{"ok": true})
	}
	return e
}
func (a *API) audits(w http.ResponseWriter, r *http.Request) error {
	f, e := filter(r)
	if e != nil {
		return e
	}
	v, e := a.service.Audits(r.Context(), f)
	if e == nil {
		respond(w, 200, v)
	}
	return e
}

func (a *API) defaultTemplate(w http.ResponseWriter, r *http.Request) error {
	respond(w, 200, map[string]string{"html": h5.DefaultTemplate})
	return nil
}
func (a *API) previewTemplate(w http.ResponseWriter, r *http.Request) error {
	var input templatePreviewInput
	if err := decode(w, r, &input); err != nil {
		return err
	}
	html, err := renderTemplatePreview(input)
	if err != nil {
		return err
	}
	respond(w, 200, map[string]string{"html": html})
	return nil
}

type templatePreviewInput struct {
	Campaign draw.Campaign `json:"campaign"`
	Phase    string        `json:"phase"`
	Result   string        `json:"result"`
}

func renderTemplatePreview(input templatePreviewInput) (string, error) {
	if err := input.Campaign.Validate(); err != nil {
		return "", err
	}
	switch input.Phase {
	case "active", "paused", "upcoming", "ended":
	default:
		return "", fmt.Errorf("%w: 预览状态不合法", draw.ErrInvalid)
	}
	switch input.Result {
	case "won", "lost":
	default:
		return "", fmt.Errorf("%w: 预览结果不合法", draw.ErrInvalid)
	}
	input.Campaign.State = draw.Active
	if input.Campaign.ID == "" {
		input.Campaign.ID = "00000000-0000-4000-8000-000000000000"
	}
	return h5.Render(input.Campaign, h5.Options{Preview: true, Phase: input.Phase, Result: input.Result})
}
