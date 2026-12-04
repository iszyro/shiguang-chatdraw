package identity

import (
	"errors"
	"strings"
	"time"
)

var (
	ErrUnauthenticated = errors.New("unauthenticated")
	ErrInvalidState    = errors.New("invalid_oauth_state")
	ErrProvider        = errors.New("identity_provider_unavailable")
)

type User struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name"`
	Provider    string `json:"provider"`
}

type ExternalIdentity struct {
	Provider    string
	AppID       string
	Subject     string
	DisplayName string
}

func (e ExternalIdentity) Valid() bool {
	return (e.Provider == "wechat" || e.Provider == "development") &&
		strings.TrimSpace(e.AppID) != "" && len(e.AppID) <= 128 &&
		strings.TrimSpace(e.Subject) != "" && len(e.Subject) <= 128 &&
		strings.TrimSpace(e.DisplayName) != "" && len(e.DisplayName) <= 128
}

type OAuthState struct {
	ReturnTo  string
	ExpiresAt time.Time
}
