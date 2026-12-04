package postgres

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/identity"
)

func TestAuthSessionPersistenceRevocationAndAccountIsolation(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	auth := application.AuthService{Store: s}
	external := identity.ExternalIdentity{Provider: "wechat", AppID: "wx-app", Subject: "openid", DisplayName: "微信用户"}
	user, token, _, err := auth.SignIn(ctx, external)
	if err != nil {
		t.Fatal(err)
	}
	replay, token2, _, err := auth.SignIn(ctx, external)
	if err != nil || user.ID != replay.ID || token == token2 {
		t.Fatalf("stable account / rotated session: %v", err)
	}
	actual, err := s.SessionUser(ctx, application.HashAuthToken(token))
	if err != nil || actual.ID != user.ID {
		t.Fatalf("session: %+v %v", actual, err)
	}
	external.AppID = "other-app"
	other, _, _, err := auth.SignIn(ctx, external)
	if err != nil || other.ID == user.ID {
		t.Fatal("different app identities merged", err)
	}
	external.Provider = "development"
	external.AppID = "local"
	dev, _, _, err := auth.SignIn(ctx, external)
	if err != nil || dev.ID == user.ID {
		t.Fatal("development identity impersonated WeChat", err)
	}
	var rawStored bool
	if err = s.Pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM auth_sessions WHERE token_hash=$1)", token).Scan(&rawStored); err != nil {
		t.Fatal(err)
	}
	if rawStored {
		t.Fatal("raw session token stored")
	}
	if err = s.DeleteSession(ctx, application.HashAuthToken(token)); err != nil {
		t.Fatal(err)
	}
	if _, err = s.SessionUser(ctx, application.HashAuthToken(token)); !errors.Is(err, identity.ErrUnauthenticated) {
		t.Fatal("revoked session still valid", err)
	}
	if _, err = s.Pool.Exec(ctx, "UPDATE auth_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1", application.HashAuthToken(token2)); err != nil {
		t.Fatal(err)
	}
	if _, err = s.SessionUser(ctx, application.HashAuthToken(token2)); !errors.Is(err, identity.ErrUnauthenticated) {
		t.Fatal("expired session still valid", err)
	}
}
func TestOAuthStateOneTimeConcurrentConsumption(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	hash := application.HashAuthToken(application.NewAuthToken())
	if err := s.CreateOAuthState(ctx, hash, identity.OAuthState{ReturnTo: "/h5", ExpiresAt: time.Now().Add(time.Minute)}); err != nil {
		t.Fatal(err)
	}
	var successes atomic.Int64
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			state, err := s.ConsumeOAuthState(ctx, hash)
			if err == nil {
				successes.Add(1)
				if state.ReturnTo != "/h5" {
					t.Error("bad return path")
				}
			} else if !errors.Is(err, identity.ErrInvalidState) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if successes.Load() != 1 {
		t.Fatalf("consumed %d times", successes.Load())
	}
	if err := s.CreateOAuthState(ctx, hash, identity.OAuthState{ReturnTo: "/h5", ExpiresAt: time.Now().Add(-time.Minute)}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ConsumeOAuthState(ctx, hash); !errors.Is(err, identity.ErrInvalidState) {
		t.Fatal("expired state accepted", err)
	}
}
func TestPublicCampaignListDoesNotExposeDrafts(t *testing.T) {
	s := testStore(t)
	c := newCampaign(t, s, "instant", 10, 1)
	c.ID = ""
	if _, err := (application.Service{Store: s}).Save(context.Background(), c, "test", false); err != nil {
		t.Fatal(err)
	}
	page, err := (application.Service{Store: s}).Campaigns(context.Background(), application.Filter{PublicOnly: true, Limit: 20})
	if err != nil || page.Total != 1 || len(page.Items) != 1 || page.Items[0].State == "draft" {
		t.Fatalf("public list %+v %v", page, err)
	}
}
