package postgres

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
)

type transaction struct{ tx pgx.Tx }

var _ application.Store = (*Store)(nil)
var _ application.Transaction = (*transaction)(nil)

func (s *Store) Transaction(ctx context.Context, fn func(application.Transaction) error) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if err = fn(&transaction{tx}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (t *transaction) Now(ctx context.Context) (now time.Time, err error) {
	err = t.tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&now)
	return
}
func (t *transaction) Campaign(ctx context.Context, id string, exclusive bool) (draw.Campaign, error) {
	lock := "FOR SHARE"
	if exclusive {
		lock = "FOR UPDATE"
	}
	return loadCampaign(ctx, t.tx, id, lock)
}
func (t *transaction) Audit(ctx context.Context, actor, action, target string) error {
	return audit(ctx, t.tx, actor, action, target)
}
