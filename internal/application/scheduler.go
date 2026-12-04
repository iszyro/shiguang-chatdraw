package application

import (
	"context"

	"shiguang-chatdraw/internal/domain/draw"
)

func (s Service) SettleDue(ctx context.Context) (bool, error) {
	return s.Store.SettleDue(ctx, func(tx Transaction, c draw.Campaign) error {
		action := "campaign.expire"
		if c.Mode == draw.Scheduled {
			action = "campaign.settle"
			capacity := 0
			for _, p := range c.Prizes {
				capacity += int(p.Stock)
			}
			reservoir := draw.NewReservoir(capacity, draw.SecureRandom)
			if err := tx.PendingRecords(ctx, c.ID, reservoir.Add); err != nil {
				return err
			}
			if err := reservoir.Shuffle(); err != nil {
				return err
			}
			if err := tx.LosePending(ctx, c.ID); err != nil {
				return err
			}
			idx := 0
			for _, p := range c.Prizes {
				n := min(int(p.Stock), len(reservoir.IDs)-idx)
				if n > 0 {
					if err := tx.Award(ctx, reservoir.IDs[idx:idx+n], p); err != nil {
						return err
					}
				}
				if err := tx.SetStock(ctx, p.ID, p.Stock-int64(n)); err != nil {
					return err
				}
				idx += n
			}
		}
		if err := tx.CompleteSettlement(ctx, c.ID); err != nil {
			return err
		}
		return tx.Audit(ctx, "scheduler", action, c.ID)
	})
}
