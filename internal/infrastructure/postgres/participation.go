package postgres

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"shiguang-chatdraw/internal/domain/draw"
)

const recordColumns = `r.id::text,r.campaign_id::text,c.config->>'name',r.user_id,r.idempotency_key,r.status,r.prize_id::text,r.prize_name,r.created_at,r.decided_at,r.claimed_at`

type scanner interface{ Scan(...any) error }

func scanRecord(row scanner) (draw.Record, error) {
	var r draw.Record
	err := row.Scan(&r.ID, &r.CampaignID, &r.CampaignName, &r.UserID, &r.IdempotencyKey, &r.Status, &r.PrizeID, &r.PrizeName, &r.CreatedAt, &r.DecidedAt, &r.ClaimedAt)
	return r, err
}

func (s *Store) Participate(ctx context.Context, id, user, key string, mode draw.Mode) (draw.Record, error) {
	id = strings.ToLower(id)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return draw.Record{}, err
	}
	defer rollback(tx)
	// This lock is scoped to one campaign+user, never an entire activity. It also
	// serializes duplicate requests before checking the unique idempotency key.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", id+"/"+user); err != nil {
		return draw.Record{}, err
	}
	c, err := loadCampaign(ctx, tx, id, "FOR SHARE")
	if err != nil {
		return draw.Record{}, err
	}
	if c.Mode != mode {
		return draw.Record{}, draw.ErrInvalid
	}
	existing, err := scanRecord(tx.QueryRow(ctx, "SELECT "+recordColumns+" FROM records r JOIN campaigns c ON c.id=r.campaign_id WHERE r.campaign_id=$1 AND r.user_id=$2 AND r.idempotency_key=$3", id, user, key))
	if err == nil {
		return existing, tx.Commit(ctx)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return draw.Record{}, err
	}
	var now time.Time
	if err = tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&now); err != nil {
		return draw.Record{}, err
	}
	if err = c.CanParticipate(now, mode); err != nil {
		return draw.Record{}, err
	}
	var used int
	err = tx.QueryRow(ctx, `INSERT INTO participation_quotas(campaign_id,user_id,used) VALUES($1,$2,1)
	ON CONFLICT(campaign_id,user_id) DO UPDATE SET used=participation_quotas.used+1 WHERE participation_quotas.used<$3 RETURNING used`, id, user, c.PerUserLimit).Scan(&used)
	if errors.Is(err, pgx.ErrNoRows) {
		return draw.Record{}, draw.ErrLimit
	}
	if err != nil {
		return draw.Record{}, err
	}
	r := draw.Record{ID: newID(), CampaignID: id, CampaignName: c.Name, UserID: user, IdempotencyKey: key, Status: "pending", CreatedAt: now}
	if mode == draw.Instant {
		r.Status = "lost"
		r.DecidedAt = &now
		sampler, e := s.sampler(c)
		if e != nil {
			return r, e
		}
		index, e := sampler.Pick(draw.SecureRandom)
		if e != nil {
			return r, e
		}
		if index >= 0 {
			p := c.Prizes[index]
			ok, e := takeStock(ctx, tx, p.ID)
			if e != nil {
				return r, e
			}
			if ok {
				r.Status = "won"
				r.PrizeID = &p.ID
				r.PrizeName = &p.Name
			}
		}
	}
	_, err = tx.Exec(ctx, `INSERT INTO records(id,campaign_id,user_id,idempotency_key,status,prize_id,prize_name,created_at,decided_at)
	VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, r.ID, id, user, key, r.Status, r.PrizeID, r.PrizeName, now, r.DecidedAt)
	if err != nil {
		return r, err
	}
	return r, tx.Commit(ctx)
}

func takeStock(ctx context.Context, tx pgx.Tx, prize string) (bool, error) {
	start, err := draw.SecureRandom(draw.Buckets)
	if err != nil {
		return false, err
	}
	var remaining int64
	err = tx.QueryRow(ctx, `WITH picked AS (
	 SELECT prize_id,bucket FROM inventory WHERE prize_id=$1 AND remaining>0
	 ORDER BY (bucket::int-$2::int+64)%64 FOR UPDATE SKIP LOCKED LIMIT 1
	) UPDATE inventory i SET remaining=i.remaining-1 FROM picked p
	WHERE i.prize_id=p.prize_id AND i.bucket=p.bucket AND i.remaining>0 RETURNING i.remaining`, prize, start).Scan(&remaining)
	if err == nil {
		return true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}
	// SKIP LOCKED does not mean sold out. If positive rows are merely locked,
	// roll back the whole attempt and let the client retry with the same key.
	var available bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM inventory WHERE prize_id=$1 AND remaining>0)", prize).Scan(&available); err != nil {
		return false, err
	}
	if available {
		return false, draw.ErrBusy
	}
	return false, nil
}

func (s *Store) Claim(ctx context.Context, id, actor string) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	var status string
	var claimed *time.Time
	err = tx.QueryRow(ctx, "SELECT status,claimed_at FROM records WHERE id=$1 FOR UPDATE", id).Scan(&status, &claimed)
	if errors.Is(err, pgx.ErrNoRows) {
		return draw.ErrNotFound
	}
	if err != nil {
		return err
	}
	if status != "won" {
		return draw.ErrState
	}
	if claimed != nil {
		return tx.Commit(ctx)
	}
	if _, err = tx.Exec(ctx, "UPDATE records SET claimed_at=clock_timestamp() WHERE id=$1", id); err != nil {
		return err
	}
	if err = audit(ctx, tx, actor, "record.claim", id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
