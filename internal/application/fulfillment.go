package application

import (
	"context"
	"fmt"
	"strings"

	"shiguang-chatdraw/internal/domain/draw"
)

type ClaimAction struct {
	ExpectedRevision *int64            `json:"expected_revision,omitempty"`
	Action           string            `json:"action"`
	Values           map[string]string `json:"values,omitempty"`
	Reason           string            `json:"reason,omitempty"`
	Delivery         draw.Delivery     `json:"delivery"`
}

// Every transition locks the winning record, including submission versus delivery races.
func (s Service) UpdateFulfillment(ctx context.Context, id, user, actor string, input ClaimAction) (out draw.Record, err error) {
	err = s.Store.Transaction(ctx, func(tx Transaction) error {
		r, e := tx.Record(ctx, id)
		if e != nil {
			return e
		}
		if user != "" && r.UserID != user {
			return draw.ErrNotFound
		}
		if r.Status != "won" || r.PrizeID == nil {
			return draw.ErrState
		}
		c, e := tx.Campaign(ctx, r.CampaignID, false)
		if e != nil {
			return e
		}
		var prize *draw.Prize
		for i := range c.Prizes {
			if c.Prizes[i].ID == *r.PrizeID {
				prize = &c.Prizes[i]
				break
			}
		}
		if prize == nil {
			return draw.ErrState
		}
		r.FulfillmentPrize = prize

		// The caller must confirm the version they actually reviewed, under the record lock.
		if user == "" && input.ExpectedRevision == nil {
			return fmt.Errorf("%w: 请先读取获奖记录并核对资料", draw.ErrInvalid)
		}
		if input.ExpectedRevision != nil && *input.ExpectedRevision != r.Fulfillment.Revision {
			// Only a retry of the immediately preceding identical completion is idempotent.
			history := r.Fulfillment.History
			if user == "" && input.Action == "complete" && r.ClaimedAt != nil &&
				*input.ExpectedRevision == r.Fulfillment.Revision-1 && len(history) > 0 && history[len(history)-1].Action == "complete" &&
				normalizedDelivery(prize.Method(), input.Delivery) == r.Fulfillment.Delivery {
				out = r
				return nil
			}
			return draw.ErrConflict
		}
		now, e := tx.Now(ctx)
		if e != nil {
			return e
		}
		event := draw.FulfillmentEvent{Action: input.Action, Actor: actor, At: now}
		invalid := func(msg string) error { return fmt.Errorf("%w: %s", draw.ErrInvalid, msg) }
		switch input.Action {
		case "submit":
			if user == "" || r.ClaimedAt != nil || len(prize.ClaimFields) == 0 {
				return draw.ErrState
			}
			if e = prize.ValidateClaimValues(input.Values); e != nil {
				return e
			}
			r.Fulfillment.Values = make(map[string]string, len(input.Values))
			for k, v := range input.Values {
				r.Fulfillment.Values[k] = strings.TrimSpace(v)
			}
			r.Fulfillment.SubmittedAt = &now
			r.Fulfillment.ReturnReason = ""
		case "return":
			if user != "" || r.ClaimedAt != nil || r.Fulfillment.SubmittedAt == nil || r.Fulfillment.ReturnReason != "" {
				return draw.ErrState
			}
			reason := strings.TrimSpace(input.Reason)
			if reason == "" || len(reason) > 2000 {
				return invalid("退回原因必填且不超过 2000 字节")
			}
			r.Fulfillment.ReturnReason = reason
			event.Reason = reason
		case "complete", "correct":
			if user != "" {
				return draw.ErrState
			}
			if input.Action == "correct" && r.ClaimedAt == nil {
				return draw.ErrState
			}
			if input.Action == "complete" && len(prize.ClaimFields) > 0 {
				if r.Fulfillment.SubmittedAt == nil || r.Fulfillment.ReturnReason != "" {
					return draw.ErrState
				}
				if e = prize.ValidateClaimValues(r.Fulfillment.Values); e != nil {
					return e
				}
			}
			d := normalizedDelivery(prize.Method(), input.Delivery)
			switch prize.Method() {
			case "shipping":
				if d.Carrier == "" || d.TrackingNumber == "" || len(d.Carrier) > 200 || len(d.TrackingNumber) > 200 {
					return invalid("物流公司和单号必填且各不超过 200 字节")
				}
				d.Content = ""
			case "online":
				if d.Content == "" || len(d.Content) > 8000 {
					return invalid("线上交付内容必填且不超过 8000 字节")
				}
				d.Carrier = ""
				d.TrackingNumber = ""
			case "onsite":
				if input.Action == "correct" {
					return draw.ErrState
				}
				d = draw.Delivery{}
			}
			if input.Action == "complete" && r.ClaimedAt != nil {
				if r.Fulfillment.Delivery == d {
					out = r
					return nil
				}
				return draw.ErrState
			}
			r.Fulfillment.Delivery = d
			event.Delivery = &d
			if r.ClaimedAt == nil {
				r.ClaimedAt = &now
			}
		default:
			return draw.ErrInvalid
		}
		r.Fulfillment.Revision++
		r.Fulfillment.History = append(r.Fulfillment.History, event)
		r.RefreshFulfillmentStatus()
		if e = tx.SaveFulfillment(ctx, r); e != nil {
			return e
		}
		if e = tx.Audit(ctx, actor, "record."+input.Action, id); e != nil {
			return e
		}
		out = r
		return nil
	})
	return
}

func (s Service) UpdatePrizeInstructions(ctx context.Context, id, prizeID, instructions, actor string) error {
	if len(instructions) > 4000 {
		return draw.ErrInvalid
	}
	return s.Store.Transaction(ctx, func(tx Transaction) error {
		c, e := tx.Campaign(ctx, id, true)
		if e != nil {
			return e
		}
		for i := range c.Prizes {
			if c.Prizes[i].ID != prizeID {
				continue
			}
			c.Prizes[i].ClaimInstructions = strings.TrimSpace(instructions)
			if e = tx.SaveCampaign(ctx, c, true); e != nil {
				return e
			}
			return tx.Audit(ctx, actor, "prize.instructions", prizeID)
		}
		return draw.ErrNotFound
	})
}

func normalizedDelivery(method string, input draw.Delivery) draw.Delivery {
	switch method {
	case "shipping":
		return draw.Delivery{Carrier: strings.TrimSpace(input.Carrier), TrackingNumber: strings.TrimSpace(input.TrackingNumber)}
	case "online":
		return draw.Delivery{Content: strings.TrimSpace(input.Content)}
	default:
		return draw.Delivery{}
	}
}
