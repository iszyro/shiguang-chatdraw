package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"shiguang-chatdraw/internal/domain/identity"
)

func (s *Store) CreateOAuthState(ctx context.Context, hash string, state identity.OAuthState) error {
	_, err := s.Pool.Exec(ctx, "INSERT INTO oauth_states(token_hash,return_to,expires_at) VALUES($1,$2,$3)", hash, state.ReturnTo, state.ExpiresAt)
	return err
}

func (s *Store) ConsumeOAuthState(ctx context.Context, hash string) (identity.OAuthState, error) {
	var state identity.OAuthState
	err := s.Pool.QueryRow(ctx, "DELETE FROM oauth_states WHERE token_hash=$1 AND expires_at>clock_timestamp() RETURNING return_to,expires_at", hash).Scan(&state.ReturnTo, &state.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		err = identity.ErrInvalidState
	}
	return state, err
}

func (s *Store) SignIn(ctx context.Context, external identity.ExternalIdentity, hash string, expires time.Time) (identity.User, error) {
	if !external.Valid() {
		return identity.User{}, identity.ErrUnauthenticated
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return identity.User{}, err
	}
	defer rollback(tx)
	var user identity.User
	err = tx.QueryRow(ctx, `INSERT INTO auth_users(id,provider,provider_app_id,provider_subject,display_name)
	VALUES($1,$2,$3,$4,$5) ON CONFLICT(provider,provider_app_id,provider_subject)
	DO UPDATE SET display_name=EXCLUDED.display_name,last_login_at=clock_timestamp()
	RETURNING id::text,display_name,provider`, newID(), external.Provider, external.AppID, external.Subject, external.DisplayName).Scan(&user.ID, &user.DisplayName, &user.Provider)
	if err != nil {
		return user, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)", hash, user.ID, expires); err != nil {
		return user, err
	}
	return user, tx.Commit(ctx)
}

func (s *Store) SessionUser(ctx context.Context, hash string) (identity.User, error) {
	var user identity.User
	err := s.Pool.QueryRow(ctx, `SELECT u.id::text,u.display_name,u.provider FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id
	WHERE s.token_hash=$1 AND s.expires_at>clock_timestamp()`, hash).Scan(&user.ID, &user.DisplayName, &user.Provider)
	if errors.Is(err, pgx.ErrNoRows) {
		err = identity.ErrUnauthenticated
	}
	return user, err
}

func (s *Store) DeleteSession(ctx context.Context, hash string) error {
	_, err := s.Pool.Exec(ctx, "DELETE FROM auth_sessions WHERE token_hash=$1", hash)
	return err
}
