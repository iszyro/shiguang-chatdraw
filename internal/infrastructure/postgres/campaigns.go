package postgres

import (
	"context"
	"encoding/json"
	"shiguang-chatdraw/internal/domain/draw"
)

func (t *transaction) SaveCampaign(ctx context.Context, c draw.Campaign, update bool) error {
	raw, err := json.Marshal(c)
	if err != nil {
		return err
	}
	if update {
		_, err = t.tx.Exec(ctx, "UPDATE campaigns SET mode=$2,starts_at=$3,ends_at=$4,draw_at=$5,config=$6 WHERE id=$1", c.ID, c.Mode, c.StartsAt, c.EndsAt, c.DrawAt, raw)
	} else {
		_, err = t.tx.Exec(ctx, "INSERT INTO campaigns(id,state,mode,starts_at,ends_at,draw_at,config,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)", c.ID, c.State, c.Mode, c.StartsAt, c.EndsAt, c.DrawAt, raw, c.CreatedAt)
	}
	return err
}
func (t *transaction) SetState(ctx context.Context, id string, state draw.State) error {
	_, err := t.tx.Exec(ctx, "UPDATE campaigns SET state=$2 WHERE id=$1", id, state)
	return err
}
func (t *transaction) InitInventory(ctx context.Context, c draw.Campaign) error {
	for _, p := range c.Prizes {
		_, err := t.tx.Exec(ctx, `INSERT INTO inventory(campaign_id,prize_id,bucket,remaining)
  SELECT $1,$2,b, $3::bigint/64+CASE WHEN b < $3::bigint%64 THEN 1 ELSE 0 END FROM generate_series(0,63) b`, c.ID, p.ID, p.Stock)
		if err != nil {
			return err
		}
	}
	return nil
}
