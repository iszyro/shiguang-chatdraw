package postgres

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
	"shiguang-chatdraw/internal/domain/draw"
)

const inventoryBuckets = 64

const recordColumns = `r.id::text,r.campaign_id::text,c.config->>'name',r.user_id,r.idempotency_key,r.status,r.prize_id::text,r.prize_name,r.created_at,r.decided_at,r.claimed_at,r.fulfillment, (SELECT p FROM jsonb_array_elements(c.config->'prizes') p WHERE p->>'id'=r.prize_id::text)`

type scanner interface{ Scan(...any) error }

func scanRecord(row scanner) (draw.Record, error) {
	var r draw.Record
	var raw, prize []byte
	err := row.Scan(&r.ID, &r.CampaignID, &r.CampaignName, &r.UserID, &r.IdempotencyKey, &r.Status, &r.PrizeID, &r.PrizeName, &r.CreatedAt, &r.DecidedAt, &r.ClaimedAt, &raw, &prize)
	if err == nil {
		err = json.Unmarshal(raw, &r.Fulfillment)
	}
	if err == nil && len(prize) > 0 {
		err = json.Unmarshal(prize, &r.FulfillmentPrize)
	}
	r.RefreshFulfillmentStatus()
	return r, err
}

func (t *transaction) LockParticipant(ctx context.Context, id, user string) error {
	_, err := t.tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", id+"/"+user)
	return err
}
func (t *transaction) FindParticipation(ctx context.Context, id, user, key string) (draw.Record, error) {
	r, err := scanRecord(t.tx.QueryRow(ctx, "SELECT "+recordColumns+" FROM records r JOIN campaigns c ON c.id=r.campaign_id WHERE r.campaign_id=$1 AND r.user_id=$2 AND r.idempotency_key=$3", id, user, key))
	if errors.Is(err, pgx.ErrNoRows) {
		err = draw.ErrNotFound
	}
	return r, err
}
func (t *transaction) UseQuota(ctx context.Context, id, user string, limit int) error {
	var used int
	err := t.tx.QueryRow(ctx, `INSERT INTO participation_quotas(campaign_id,user_id,used) VALUES($1,$2,1)
 ON CONFLICT(campaign_id,user_id) DO UPDATE SET used=participation_quotas.used+1 WHERE participation_quotas.used<$3 RETURNING used`, id, user, limit).Scan(&used)
	if errors.Is(err, pgx.ErrNoRows) {
		return draw.ErrLimit
	}
	return err
}
func (t *transaction) InsertRecord(ctx context.Context, r draw.Record) error {
	_, err := t.tx.Exec(ctx, `INSERT INTO records(id,campaign_id,user_id,idempotency_key,status,prize_id,prize_name,created_at,decided_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, r.ID, r.CampaignID, r.UserID, r.IdempotencyKey, r.Status, r.PrizeID, r.PrizeName, r.CreatedAt, r.DecidedAt)
	return err
}
func (t *transaction) Record(ctx context.Context, id string) (draw.Record, error) {
	r, err := scanRecord(t.tx.QueryRow(ctx, "SELECT "+recordColumns+" FROM records r JOIN campaigns c ON c.id=r.campaign_id WHERE r.id=$1 FOR UPDATE OF r", id))
	if errors.Is(err, pgx.ErrNoRows) {
		err = draw.ErrNotFound
	}
	return r, err
}
func (t *transaction) TakeStock(ctx context.Context, prize string) (bool, error) {
	start, err := draw.SecureRandom(inventoryBuckets)
	if err != nil {
		return false, err
	}
	var remaining int64
	err = t.tx.QueryRow(ctx, `WITH picked AS (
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
	if err = t.tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM inventory WHERE prize_id=$1 AND remaining>0)", prize).Scan(&available); err != nil {
		return false, err
	}
	if available {
		return false, draw.ErrBusy
	}
	return false, nil
}

func (t *transaction) SaveFulfillment(ctx context.Context, r draw.Record) error {
	raw, err := json.Marshal(r.Fulfillment)
	if err != nil {
		return err
	}
	_, err = t.tx.Exec(ctx, "UPDATE records SET fulfillment=$2,claimed_at=$3 WHERE id=$1", r.ID, raw, r.ClaimedAt)
	return err
}
