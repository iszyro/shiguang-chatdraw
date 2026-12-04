package httpapi

import (
	"crypto/subtle"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strings"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/identity"
)

const sessionCookieName = "shiguang_chatdraw_session"
const stateCookieName = "shiguang_chatdraw_oauth_state"

type AuthConfig struct {
	AppID     string
	AppSecret string
	DevLogin  bool
}

func (c AuthConfig) Validate() error {
	if (c.AppID == "") != (c.AppSecret == "") {
		return errors.New("WECHAT_APP_ID and WECHAT_APP_SECRET must be configured together")
	}
	return nil
}

type Auth struct {
	service  application.AuthService
	provider application.WeChatProvider
	config   AuthConfig
}

func NewAuth(store application.AuthStore, provider application.WeChatProvider, config AuthConfig) (*Auth, error) {
	if err := config.Validate(); err != nil {
		return nil, err
	}
	return &Auth{service: application.AuthService{Store: store}, provider: provider, config: config}, nil
}

func (a *Auth) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/auth/config", a.configuration)
	mux.HandleFunc("GET /api/auth/me", a.me)
	mux.HandleFunc("POST /api/auth/dev-login", a.devLogin)
	mux.HandleFunc("POST /api/auth/logout", a.logout)
	mux.HandleFunc("GET /api/auth/wechat/start", a.start)
	mux.HandleFunc("GET /api/auth/wechat/callback", a.callback)
}

func (a *Auth) configuration(w http.ResponseWriter, _ *http.Request) {
	respond(w, 200, map[string]bool{"wechat_enabled": a.config.AppID != "", "dev_login_enabled": a.config.DevLogin})
}

func (a *Auth) currentUser(r *http.Request) (identity.User, error) {
	cookie, err := r.Cookie(sessionCookieName)
	if err != nil || len(cookie.Value) != 43 {
		return identity.User{}, identity.ErrUnauthenticated
	}
	return a.service.Store.SessionUser(r.Context(), application.HashAuthToken(cookie.Value))
}

func (a *Auth) originAllowed(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	return origin == "" || origin == requestOrigin(r)
}

func (a *Auth) me(w http.ResponseWriter, r *http.Request) {
	user, err := a.currentUser(r)
	if err != nil {
		a.authError(w, err)
		return
	}
	respond(w, 200, user)
}

func (a *Auth) authError(w http.ResponseWriter, err error) {
	if errors.Is(err, identity.ErrUnauthenticated) {
		writeError(w, 401, "unauthorized", "请先登录后参与活动")
		return
	}
	writeError(w, 503, "auth_unavailable", "登录服务暂不可用，请稍后重试")
}

var developmentUserPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

func (a *Auth) devLogin(w http.ResponseWriter, r *http.Request) {
	if !a.config.DevLogin {
		writeError(w, 404, "not_found", "本地体验登录未启用")
		return
	}
	if !a.originAllowed(r) {
		writeError(w, 403, "forbidden", "请求来源不允许")
		return
	}
	var input struct {
		UserID string `json:"user_id"`
	}
	if err := decode(w, r, &input); err != nil || !developmentUserPattern.MatchString(input.UserID) {
		writeError(w, 400, "invalid_input", "体验用户 ID 需为 1～64 位字母、数字、下划线或短横线")
		return
	}
	user, token, expires, err := a.service.SignIn(r.Context(), identity.ExternalIdentity{Provider: "development", AppID: "local", Subject: input.UserID, DisplayName: "体验用户 " + input.UserID})
	if err != nil {
		a.authError(w, err)
		return
	}
	a.setSession(w, r, token, expires)
	respond(w, 200, user)
}

func (a *Auth) logout(w http.ResponseWriter, r *http.Request) {
	if !a.originAllowed(r) {
		writeError(w, 403, "forbidden", "请求来源不允许")
		return
	}
	if cookie, err := r.Cookie(sessionCookieName); err == nil {
		if err = a.service.Store.DeleteSession(r.Context(), application.HashAuthToken(cookie.Value)); err != nil {
			a.authError(w, err)
			return
		}
	}
	a.cookie(w, r, sessionCookieName, "", "/api", -1, time.Unix(1, 0))
	respond(w, 200, map[string]bool{"ok": true})
}

func safeReturnTo(raw string) string {
	if raw == "" {
		return "/h5"
	}
	u, err := url.ParseRequestURI(raw)
	if err != nil || u.IsAbs() || u.Host != "" || strings.Contains(raw, "\\") || path.Clean(u.Path) != u.Path || (u.Path != "/h5" && !strings.HasPrefix(u.Path, "/h5/")) {
		return "/h5"
	}
	return u.RequestURI()
}

func (a *Auth) start(w http.ResponseWriter, r *http.Request) {
	if a.config.AppID == "" || a.provider == nil {
		writeError(w, 503, "wechat_not_configured", "微信登录尚未配置，本地可使用体验登录")
		return
	}
	token := application.NewAuthToken()
	state := identity.OAuthState{ReturnTo: safeReturnTo(r.URL.Query().Get("return_to")), ExpiresAt: time.Now().UTC().Add(5 * time.Minute)}
	if err := a.service.Store.CreateOAuthState(r.Context(), application.HashAuthToken(token), state); err != nil {
		a.authError(w, err)
		return
	}
	a.cookie(w, r, stateCookieName, token, "/api/auth/wechat", 300, state.ExpiresAt)
	query := url.Values{"appid": {a.config.AppID}, "redirect_uri": {requestOrigin(r) + "/api/auth/wechat/callback"}, "response_type": {"code"}, "scope": {"snsapi_base"}, "state": {token}}
	http.Redirect(w, r, "https://open.weixin.qq.com/connect/oauth2/authorize?"+query.Encode()+"#wechat_redirect", http.StatusFound)
}

func (a *Auth) callback(w http.ResponseWriter, r *http.Request) {
	if a.config.AppID == "" || a.provider == nil {
		writeError(w, 503, "wechat_not_configured", "微信登录尚未配置")
		return
	}
	stateToken := r.URL.Query().Get("state")
	cookie, err := r.Cookie(stateCookieName)
	if err != nil || len(stateToken) != 43 || len(cookie.Value) != 43 || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(stateToken)) != 1 {
		a.loginFailure(w, r, "/h5", "invalid_state")
		return
	}
	a.cookie(w, r, stateCookieName, "", "/api/auth/wechat", -1, time.Unix(1, 0))
	state, err := a.service.Store.ConsumeOAuthState(r.Context(), application.HashAuthToken(stateToken))
	if err != nil {
		a.loginFailure(w, r, "/h5", "invalid_state")
		return
	}
	code := r.URL.Query().Get("code")
	if code == "" {
		a.loginFailure(w, r, state.ReturnTo, "authorization_cancelled")
		return
	}
	external, err := a.provider.Exchange(r.Context(), code)
	if err != nil {
		a.loginFailure(w, r, state.ReturnTo, "wechat_failed")
		return
	}
	_, token, expires, err := a.service.SignIn(r.Context(), external)
	if err != nil {
		a.loginFailure(w, r, state.ReturnTo, "login_failed")
		return
	}
	a.setSession(w, r, token, expires)
	http.Redirect(w, r, safeReturnTo(state.ReturnTo), http.StatusSeeOther)
}

func (a *Auth) loginFailure(w http.ResponseWriter, r *http.Request, returnTo, code string) {
	u, _ := url.Parse(safeReturnTo(returnTo))
	query := u.Query()
	query.Set("auth_error", code)
	u.RawQuery = query.Encode()
	http.Redirect(w, r, u.String(), http.StatusSeeOther)
}

func (a *Auth) setSession(w http.ResponseWriter, r *http.Request, token string, expires time.Time) {
	a.cookie(w, r, sessionCookieName, token, "/api", 7*24*60*60, expires)
}
func (a *Auth) cookie(w http.ResponseWriter, r *http.Request, name, value, path string, maxAge int, expires time.Time) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, Path: path, HttpOnly: true, Secure: strings.HasPrefix(requestOrigin(r), "https://"), SameSite: http.SameSiteLaxMode, MaxAge: maxAge, Expires: expires})
}

func (a *API) userID(w http.ResponseWriter, r *http.Request) (string, bool) {
	if a.auth == nil {
		writeError(w, 401, "unauthorized", "请先登录后参与活动")
		return "", false
	}
	user, err := a.auth.currentUser(r)
	if err != nil {
		a.auth.authError(w, err)
		return "", false
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !a.auth.originAllowed(r) {
		writeError(w, 403, "forbidden", "请求来源不允许")
		return "", false
	}
	return user.ID, true
}

func ConfigFromEnvironment(getenv func(string) string) (AuthConfig, error) {
	c := AuthConfig{AppID: getenv("WECHAT_APP_ID"), AppSecret: getenv("WECHAT_APP_SECRET")}
	var err error
	c.DevLogin, err = parseBoolean(getenv("AUTH_DEV_LOGIN"), false)
	if err != nil {
		return c, fmt.Errorf("AUTH_DEV_LOGIN: %w", err)
	}
	return c, c.Validate()
}

func parseBoolean(raw string, fallback bool) (bool, error) {
	switch strings.ToLower(raw) {
	case "":
		return fallback, nil
	case "true", "1":
		return true, nil
	case "false", "0":
		return false, nil
	default:
		return false, errors.New("expected true or false")
	}
}

// requestOrigin uses the browser-facing Host, which a reverse proxy must preserve.
// Only a local TLS-terminating proxy may report an HTTPS scheme.
func requestOrigin(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	} else {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err == nil && net.ParseIP(host).IsLoopback() && r.Header.Get("X-Forwarded-Proto") == "https" {
			scheme = "https"
		}
	}
	return scheme + "://" + r.Host
}
