package draw

import "time"

type Record struct {
	Fulfillment       Fulfillment `json:"fulfillment"`
	FulfillmentStatus string      `json:"fulfillment_status,omitempty"`
	FulfillmentPrize  *Prize      `json:"fulfillment_prize,omitempty"`
	ID                string      `json:"id"`
	CampaignID        string      `json:"campaign_id"`
	CampaignName      string      `json:"campaign_name"`
	UserID            string      `json:"user_id"`
	IdempotencyKey    string      `json:"idempotency_key"`
	Status            string      `json:"status"`
	PrizeID           *string     `json:"prize_id"`
	PrizeName         *string     `json:"prize_name"`
	CreatedAt         time.Time   `json:"created_at"`
	DecidedAt         *time.Time  `json:"decided_at"`
	ClaimedAt         *time.Time  `json:"claimed_at"`
}

func (r *Record) RefreshFulfillmentStatus() {
	r.FulfillmentStatus = ""
	if r.Status != "won" {
		return
	}
	switch {
	case r.ClaimedAt != nil:
		r.FulfillmentStatus = "completed"
	case r.Fulfillment.ReturnReason != "":
		r.FulfillmentStatus = "needs_correction"
	case r.Fulfillment.SubmittedAt != nil:
		r.FulfillmentStatus = "awaiting_delivery"
	case r.FulfillmentPrize != nil && len(r.FulfillmentPrize.ClaimFields) > 0:
		r.FulfillmentStatus = "awaiting_submission"
	default:
		r.FulfillmentStatus = "awaiting_delivery"
	}
}
