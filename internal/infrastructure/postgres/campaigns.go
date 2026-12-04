package postgres

import (
	"context"
	"encoding/json"
	"time"

	"shiguang-chatdraw/internal/domain/draw"
)

func (s *Store) SaveCampaign(ctx context.Context, c draw.Campaign, actor string, update bool) (draw.Campaign, error) {
	if err := c.Validate(); err != nil {
		return c, err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return c, err
	}
	defer rollback(tx)
	if update {
		old, e := loadCampaign(ctx, tx, c.ID, "FOR UPDATE")
		if e != nil {
			return c, e
		}
		if old.State != draw.Draft {
			return c, draw.ErrState
		}
		c.CreatedAt = old.CreatedAt
	} else {
		c.ID = newID()
		c.CreatedAt = time.Now().UTC()
	}
	c.State = draw.Draft
	for i := range c.Prizes {
		c.Prizes[i].ID = newID()
	}
	raw, err := json.Marshal(c)
	if err != nil {
		return c, err
	}
	if update {
		_, err = tx.Exec(ctx, "UPDATE campaigns SET mode=$2,starts_at=$3,ends_at=$4,draw_at=$5,config=$6 WHERE id=$1", c.ID, c.Mode, c.StartsAt, c.EndsAt, c.DrawAt, raw)
	} else {
		_, err = tx.Exec(ctx, "INSERT INTO campaigns(id,state,mode,starts_at,ends_at,draw_at,config,created_at) VALUES($1,'draft',$2,$3,$4,$5,$6,$7)", c.ID, c.Mode, c.StartsAt, c.EndsAt, c.DrawAt, raw, c.CreatedAt)
	}
	if err != nil {
		return c, err
	}
	action := "campaign.create"
	if update {
		action = "campaign.update"
	}
	if err = audit(ctx, tx, actor, action, c.ID); err != nil {
		return c, err
	}
	return c, tx.Commit(ctx)
}

func (s *Store) Transition(ctx context.Context, id, action, actor string) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	c, err := loadCampaign(ctx, tx, id, "FOR UPDATE")
	if err != nil {
		return err
	}
	var now time.Time
	if err = tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&now); err != nil {
		return err
	}
	if err = c.Transition(action, now); err != nil {
		return err
	}
	if action == "publish" {
		for _, p := range c.Prizes {
			_, err = tx.Exec(ctx, `INSERT INTO inventory(campaign_id,prize_id,bucket,remaining)
			SELECT $1,$2,b, $3::bigint/64+CASE WHEN b < $3::bigint%64 THEN 1 ELSE 0 END FROM generate_series(0,63) b`, c.ID, p.ID, p.Stock)
			if err != nil {
				return err
			}
		}
	}
	if _, err = tx.Exec(ctx, "UPDATE campaigns SET state=$2 WHERE id=$1", id, c.State); err != nil {
		return err
	}
	if err = audit(ctx, tx, actor, "campaign."+action, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
