package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"shiguang-chatdraw/internal/domain/draw"
)

// SettleDue closes one expired instant campaign or settles one due scheduled campaign.
// Registration holds a shared campaign lock;
// settlement requires an exclusive lock. A crash rolls back every result and
// stock change, so the next worker can safely pick up the campaign again.
func (s *Store) SettleDue(ctx context.Context) (worked bool, resultErr error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer rollback(tx)
	var selected string
	// Keep the campaign row lock while rolling back failed business writes. This
	// makes saving the backoff atomic with releasing the job to other workers.
	defer func() {
		if resultErr == nil || selected == "" {
			return
		}
		recovery, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer cancel()
		_, savepointErr := tx.Exec(recovery, "ROLLBACK TO SAVEPOINT settlement")
		if savepointErr == nil {
			if _, e := tx.Exec(recovery, settlementFailureSQL, selected, resultErr.Error()); e == nil {
				if e = tx.Commit(recovery); e == nil {
					return
				}
			}
		}
		// A deadline or broken connection can make the transaction unusable.
		// Roll it back before recording the failure on a fresh connection. Never
		// overwrite a campaign another worker has already completed.
		rollback(tx)
		if _, e := s.Pool.Exec(recovery, settlementFailureSQL, selected, resultErr.Error()); e != nil {
			resultErr = errors.Join(resultErr, e)
		}
	}()
	// Expiry uses the same row lock as participation and manual transitions.
	// SKIP LOCKED allows multiple workers to close different activities safely.
	var expired string
	err = tx.QueryRow(ctx, `SELECT id::text FROM campaigns
 WHERE mode='instant' AND state IN ('active','paused') AND ends_at<=clock_timestamp()
 AND (settlement_retry_at IS NULL OR settlement_retry_at<=clock_timestamp())
 ORDER BY ends_at FOR UPDATE SKIP LOCKED LIMIT 1`).Scan(&expired)
	if err == nil {
		selected = expired
		if _, err = tx.Exec(ctx, "SAVEPOINT settlement"); err != nil {
			return false, err
		}
		if _, err = tx.Exec(ctx, settlementCompleteSQL, expired); err != nil {
			return false, err
		}
		if err = audit(ctx, tx, "scheduler", "campaign.expire", expired); err != nil {
			return false, err
		}
		return true, tx.Commit(ctx)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}
	var id string
	err = tx.QueryRow(ctx, `SELECT id::text FROM campaigns WHERE mode='scheduled' AND state IN ('active','paused') AND draw_at<=clock_timestamp()
 AND (settlement_retry_at IS NULL OR settlement_retry_at<=clock_timestamp())
	ORDER BY draw_at FOR UPDATE SKIP LOCKED LIMIT 1`).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	selected = id
	if _, err = tx.Exec(ctx, "SAVEPOINT settlement"); err != nil {
		return false, err
	}
	c, err := loadCampaign(ctx, tx, id, "")
	if err != nil {
		return false, err
	}
	var capacity int
	for _, p := range c.Prizes {
		capacity += int(p.Stock)
	}
	reservoir := draw.NewReservoir(capacity, draw.SecureRandom)
	rows, err := tx.Query(ctx, "SELECT id::text FROM records WHERE campaign_id=$1 AND status='pending' ORDER BY id", id)
	if err != nil {
		return false, err
	}
	for rows.Next() {
		var rid string
		if err = rows.Scan(&rid); err != nil {
			rows.Close()
			return false, err
		}
		if err = reservoir.Add(rid); err != nil {
			rows.Close()
			return false, err
		}
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return false, err
	}
	if err = reservoir.Shuffle(); err != nil {
		return false, err
	}
	if _, err = tx.Exec(ctx, "UPDATE records SET status='lost',decided_at=clock_timestamp() WHERE campaign_id=$1 AND status='pending'", id); err != nil {
		return false, err
	}
	idx := 0
	for _, p := range c.Prizes {
		n := int(p.Stock)
		if n > len(reservoir.IDs)-idx {
			n = len(reservoir.IDs) - idx
		}
		if n > 0 {
			_, err = tx.Exec(ctx, "UPDATE records SET status='won',prize_id=$2,prize_name=$3 WHERE id=ANY($1::uuid[])", reservoir.IDs[idx:idx+n], p.ID, p.Name)
			if err != nil {
				return false, err
			}
		}
		// Distribute the remaining aggregate stock deterministically across buckets.
		_, err = tx.Exec(ctx, `UPDATE inventory SET remaining=($2::bigint/64)+CASE WHEN bucket<$2::bigint%64 THEN 1 ELSE 0 END WHERE prize_id=$1`, p.ID, p.Stock-int64(n))
		if err != nil {
			return false, err
		}
		idx += n
	}
	if _, err = tx.Exec(ctx, settlementCompleteSQL, id); err != nil {
		return false, err
	}
	if err = audit(ctx, tx, "scheduler", "campaign.settle", id); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// Retry after 5, 10, 20, ... seconds, capped at 5 minutes. SQL uses database
// time and the persisted count so restarts and replicas share the same backoff.
const settlementFailureSQL = `UPDATE campaigns SET
 settlement_retry_at=clock_timestamp()+LEAST(300,5*power(2,LEAST(settlement_failures,6)))*interval '1 second',
 settlement_failures=LEAST(settlement_failures,1000000)+1,
 settlement_last_error=left($2,2000)
 WHERE id=$1 AND state IN ('active','paused')`

const settlementCompleteSQL = `UPDATE campaigns SET state='completed',
 settlement_failures=0,settlement_retry_at=NULL,settlement_last_error=NULL WHERE id=$1`
