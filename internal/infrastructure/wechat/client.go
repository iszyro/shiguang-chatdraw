package wechat

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"shiguang-chatdraw/internal/domain/identity"
)

type Client struct {
	appID, secret, tokenURL string
	http                    *http.Client
}

func NewClient(appID, secret string) *Client {
	return &Client{appID: appID, secret: secret, tokenURL: "https://api.weixin.qq.com/sns/oauth2/access_token",
		http: &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// Exchange only needs OpenID (snsapi_base). OAuth access tokens and AppSecret
// remain on the server, and are neither returned to the browser nor logged.
func (c *Client) Exchange(ctx context.Context, code string) (identity.ExternalIdentity, error) {
	if strings.TrimSpace(code) == "" || len(code) > 512 {
		return identity.ExternalIdentity{}, identity.ErrUnauthenticated
	}
	u, err := url.Parse(c.tokenURL)
	if err != nil {
		return identity.ExternalIdentity{}, identity.ErrProvider
	}
	query := u.Query()
	query.Set("appid", c.appID)
	query.Set("secret", c.secret)
	query.Set("code", code)
	query.Set("grant_type", "authorization_code")
	u.RawQuery = query.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return identity.ExternalIdentity{}, identity.ErrProvider
	}
	response, err := c.http.Do(req)
	if err != nil {
		return identity.ExternalIdentity{}, identity.ErrProvider
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return identity.ExternalIdentity{}, identity.ErrProvider
	}
	var result struct {
		OpenID      string `json:"openid"`
		AccessToken string `json:"access_token"`
		ErrCode     int    `json:"errcode"`
	}
	if err = json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&result); err != nil || result.ErrCode != 0 || result.OpenID == "" || len(result.OpenID) > 128 || result.AccessToken == "" {
		return identity.ExternalIdentity{}, identity.ErrProvider
	}
	return identity.ExternalIdentity{Provider: "wechat", AppID: c.appID, Subject: result.OpenID, DisplayName: "微信用户"}, nil
}
