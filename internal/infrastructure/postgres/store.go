package postgres

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"shiguang-chatdraw/internal/domain/draw"
)

//go:embed migrations/*.sql
var migrations embed.FS

type Store struct {
	Pool     *pgxpool.Pool
	mu       sync.RWMutex
	samplers map[string]*draw.Sampler
}

func Open(ctx context.Context, url string, maxConns int32) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	cfg.MaxConns = maxConns
	cfg.ConnConfig.RuntimeParams["application_name"] = "shiguang-chatdraw"
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "15000"
	cfg.ConnConfig.RuntimeParams["idle_in_transaction_session_timeout"] = "30000"
	p, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	if err = p.Ping(ctx); err != nil {
		p.Close()
		return nil, err
	}
	return &Store{Pool: p, samplers: make(map[string]*draw.Sampler)}, nil
}

// Migrate is explicit (cmd/server -migrate), serialized across deployment jobs.
func (s *Store) Migrate(ctx context.Context) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(872734021)"); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"); err != nil {
		return err
	}
	files, err := migrations.ReadDir("migrations")
	if err != nil {
		return err
	}
	for _, f := range files {
		var applied bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version=$1)", f.Name()).Scan(&applied); err != nil {
			return err
		}
		if applied {
			continue
		}
		body, e := migrations.ReadFile("migrations/" + f.Name())
		if e != nil {
			return e
		}
		if _, err = tx.Exec(ctx, string(body)); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, "INSERT INTO schema_migrations(version) VALUES($1)", f.Name()); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func rollback(tx pgx.Tx) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = tx.Rollback(ctx)
}
func newID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 15) | 64
	b[8] = (b[8] & 63) | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

type queryer interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func loadCampaign(ctx context.Context, q queryer, id, lock string) (draw.Campaign, error) {
	var c draw.Campaign
	var raw []byte
	var state draw.State
	var created time.Time
	err := q.QueryRow(ctx, "SELECT config,state,created_at FROM campaigns WHERE id=$1 "+lock, id).Scan(&raw, &state, &created)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, draw.ErrNotFound
	}
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal(raw, &c); err != nil {
		return c, err
	}
	c.State = state
	c.CreatedAt = created
	return c, nil
}
func audit(ctx context.Context, tx pgx.Tx, actor, action, target string) error {
	_, err := tx.Exec(ctx, "INSERT INTO audit_logs(actor,action,target) VALUES($1,$2,$3)", actor, action, target)
	return err
}
func (s *Store) sampler(c draw.Campaign) (*draw.Sampler, error) {
	s.mu.RLock()
	sampler := s.samplers[c.ID]
	s.mu.RUnlock()
	if sampler != nil {
		return sampler, nil
	}
	compiled, err := draw.NewSampler(c.Prizes, c.MissWeight)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.samplers) >= 1024 {
		clear(s.samplers)
	}
	s.samplers[c.ID] = compiled
	return compiled, nil
}
