package application

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"time"

	"shiguang-chatdraw/internal/domain/identity"
)

type AuthStore interface {
	CreateOAuthState(context.Context, string, identity.OAuthState) error
	ConsumeOAuthState(context.Context, string) (identity.OAuthState, error)
	SignIn(context.Context, identity.ExternalIdentity, string, time.Time) (identity.User, error)
	SessionUser(context.Context, string) (identity.User, error)
	DeleteSession(context.Context, string) error
}

type WeChatProvider interface {
	Exchange(context.Context, string) (identity.ExternalIdentity, error)
}

type AuthService struct{ Store AuthStore }

func NewAuthToken() string {
	var bytes [32]byte
	_, _ = rand.Read(bytes[:])
	return base64.RawURLEncoding.EncodeToString(bytes[:])
}

func HashAuthToken(raw string) string {
	hash := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(hash[:])
}

func (s AuthService) SignIn(ctx context.Context, external identity.ExternalIdentity) (identity.User, string, time.Time, error) {
	if !external.Valid() {
		return identity.User{}, "", time.Time{}, identity.ErrUnauthenticated
	}
	token := NewAuthToken()
	expires := time.Now().UTC().Add(7 * 24 * time.Hour)
	user, err := s.Store.SignIn(ctx, external, HashAuthToken(token), expires)
	return user, token, expires, err
}
