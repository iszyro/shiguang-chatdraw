package application

import (
	"context"
	"errors"
	"testing"

	"shiguang-chatdraw/internal/domain/draw"
)

func claimFixture() (Service, *useCaseTx) {
	s, tx := testUseCase()
	tx.campaign.Prizes = []draw.Prize{{ID: "p", Name: "礼盒", Stock: 10, Weight: 1, DeliveryMethod: "shipping", ClaimFields: []draw.ClaimField{{ID: "recipient", Label: "收货地址", Type: "address", Required: true}}}}
	tx.record = draw.Record{ID: "r", UserID: "owner", CampaignID: tx.campaign.ID, Status: "won", PrizeID: &tx.campaign.Prizes[0].ID}
	return s, tx
}
func TestFulfillmentSubmissionReturnCompletionAndCorrection(t *testing.T) {
	ctx := context.Background()
	s, tx := claimFixture()
	act := func(user string, input ClaimAction) (draw.Record, error) {
		actor := user
		if actor == "" {
			actor = "admin"
			revision := tx.record.Fulfillment.Revision
			input.ExpectedRevision = &revision
		}
		return s.UpdateFulfillment(ctx, "r", user, actor, input)
	}
	values := map[string]string{"recipient.recipient": "张三", "recipient.phone": "13800138000", "recipient.address": "北京市朝阳区测试路 1 号"}
	if _, e := act("someone-else", ClaimAction{Action: "submit", Values: values}); !errors.Is(e, draw.ErrNotFound) {
		t.Fatalf("ownership: %v", e)
	}
	if _, e := act("owner", ClaimAction{Action: "complete", ExpectedRevision: new(int64)}); !errors.Is(e, draw.ErrState) {
		t.Fatalf("user delivery: %v", e)
	}
	delivery := draw.Delivery{Carrier: "顺丰", TrackingNumber: "SF12345"}
	if _, e := act("", ClaimAction{Action: "complete", Delivery: delivery}); !errors.Is(e, draw.ErrState) {
		t.Fatalf("bypass: %v", e)
	}
	if _, e := act("owner", ClaimAction{Action: "submit", Values: map[string]string{}}); !errors.Is(e, draw.ErrInvalid) {
		t.Fatalf("required: %v", e)
	}
	r, e := act("owner", ClaimAction{Action: "submit", Values: values})
	if e != nil || r.FulfillmentStatus != "awaiting_delivery" {
		t.Fatalf("submit: %+v %v", r, e)
	}
	if _, e = act("", ClaimAction{Action: "return"}); !errors.Is(e, draw.ErrInvalid) {
		t.Fatalf("missing return reason: %v", e)
	}
	r, e = act("", ClaimAction{Action: "return", Reason: "请确认地址"})
	if e != nil || r.FulfillmentStatus != "needs_correction" {
		t.Fatalf("return: %+v %v", r, e)
	}
	if _, e = act("", ClaimAction{Action: "complete", Delivery: delivery}); !errors.Is(e, draw.ErrState) {
		t.Fatalf("returned delivery: %v", e)
	}
	if _, e = act("owner", ClaimAction{Action: "submit", Values: values}); e != nil {
		t.Fatal(e)
	}
	if _, e = act("", ClaimAction{Action: "complete", ExpectedRevision: new(int64)}); !errors.Is(e, draw.ErrInvalid) {
		t.Fatalf("missing logistics: %v", e)
	}
	r, e = act("", ClaimAction{Action: "complete", Delivery: delivery})
	if e != nil || r.ClaimedAt == nil || r.FulfillmentStatus != "completed" {
		t.Fatalf("complete: %+v %v", r, e)
	}
	at := *r.ClaimedAt
	history := len(r.Fulfillment.History)
	if _, e = act("", ClaimAction{Action: "complete", Delivery: delivery}); e != nil || len(tx.record.Fulfillment.History) != history {
		t.Fatalf("duplicate completion: %v", e)
	}
	if _, e = act("owner", ClaimAction{Action: "submit", Values: values}); !errors.Is(e, draw.ErrState) {
		t.Fatalf("completed edit: %v", e)
	}
	if _, e = act("", ClaimAction{Action: "return", Reason: "撤销"}); !errors.Is(e, draw.ErrState) {
		t.Fatalf("completed return: %v", e)
	}
	delivery.TrackingNumber = "SF67890"
	if _, e = act("", ClaimAction{Action: "complete", Delivery: delivery}); !errors.Is(e, draw.ErrState) {
		t.Fatalf("completion overwrite: %v", e)
	}
	r, e = act("", ClaimAction{Action: "correct", Delivery: delivery})
	if e != nil || !r.ClaimedAt.Equal(at) || len(r.Fulfillment.History) != history+1 {
		t.Fatalf("correct: %+v %v", r, e)
	}
	if r.Fulfillment.History[history-1].Delivery.TrackingNumber != "SF12345" {
		t.Fatal("original logistics not retained")
	}
}
func TestNoFieldsAndOnlineDelivery(t *testing.T) {
	s, tx := claimFixture()
	tx.campaign.Prizes[0].ClaimFields = nil
	tx.campaign.Prizes[0].DeliveryMethod = "online"
	ctx := context.Background()
	if _, e := s.UpdateFulfillment(ctx, "r", "", "admin", ClaimAction{Action: "complete", ExpectedRevision: new(int64)}); !errors.Is(e, draw.ErrInvalid) {
		t.Fatalf("empty online content: %v", e)
	}
	r, e := s.UpdateFulfillment(ctx, "r", "", "admin", ClaimAction{Action: "complete", ExpectedRevision: new(int64), Delivery: draw.Delivery{Content: "兑换码 ABC"}})
	if e != nil || r.FulfillmentStatus != "completed" || r.Fulfillment.Delivery.Content != "兑换码 ABC" {
		t.Fatalf("online: %+v %v", r, e)
	}
}
func TestPrizeInstructionsDoNotChangePublishedRules(t *testing.T) {
	s, tx := claimFixture()
	tx.campaign.State = draw.Active
	if e := s.UpdatePrizeInstructions(context.Background(), tx.campaign.ID, "p", "新的领取说明", "admin"); e != nil {
		t.Fatal(e)
	}
	if tx.campaign.Prizes[0].ClaimInstructions != "新的领取说明" || len(tx.campaign.Prizes[0].ClaimFields) != 1 || tx.campaign.State != draw.Active {
		t.Fatal("instructions changed rules")
	}
	if _, e := s.Save(context.Background(), tx.campaign, "admin", true); !errors.Is(e, draw.ErrState) {
		t.Fatalf("published rule mutation: %v", e)
	}
}

func TestDeliveryRejectsTheAddressVersionThatWasNotReviewed(t *testing.T) {
	s, tx := claimFixture()
	ctx := context.Background()
	values := map[string]string{"recipient.recipient": "张三", "recipient.phone": "13800138000", "recipient.address": "地址 A"}
	first, e := s.UpdateFulfillment(ctx, "r", "owner", "owner", ClaimAction{Action: "submit", Values: values})
	if e != nil {
		t.Fatal(e)
	}
	reviewed := first.Fulfillment.Revision
	values["recipient.address"] = "地址 B"
	next, e := s.UpdateFulfillment(ctx, "r", "owner", "owner", ClaimAction{Action: "submit", Values: values})
	if e != nil {
		t.Fatal(e)
	}
	if next.Fulfillment.Revision == reviewed {
		t.Fatal("revision did not advance with frozen test time")
	}
	delivery := draw.Delivery{Carrier: "顺丰", TrackingNumber: "SF123"}
	for _, action := range []string{"complete", "return"} {
		_, e = s.UpdateFulfillment(ctx, "r", "", "admin", ClaimAction{Action: action, ExpectedRevision: &reviewed, Reason: "旧资料", Delivery: delivery})
		if !errors.Is(e, draw.ErrConflict) {
			t.Fatalf("%s accepted stale review: %v", action, e)
		}
	}
	if tx.record.ClaimedAt != nil || tx.record.Fulfillment.ReturnReason != "" || len(tx.record.Fulfillment.History) != 2 {
		t.Fatal("conflicting request changed the record")
	}
	if _, e = s.UpdateFulfillment(ctx, "r", "", "admin", ClaimAction{Action: "complete", Delivery: delivery}); !errors.Is(e, draw.ErrInvalid) {
		t.Fatalf("missing revision bypassed review: %v", e)
	}
	current := next.Fulfillment.Revision
	done, e := s.UpdateFulfillment(ctx, "r", "", "admin", ClaimAction{Action: "complete", ExpectedRevision: &current, Delivery: delivery})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.UpdateFulfillment(ctx, "r", "", "admin", ClaimAction{Action: "complete", ExpectedRevision: &current, Delivery: delivery}); e != nil {
		t.Fatalf("identical retry: %v", e)
	}
	newDelivery := draw.Delivery{Carrier: "顺丰", TrackingNumber: "SF456"}
	latest := done.Fulfillment.Revision
	if _, e = s.UpdateFulfillment(ctx, "r", "", "admin", ClaimAction{Action: "correct", ExpectedRevision: &latest, Delivery: newDelivery}); e != nil {
		t.Fatal(e)
	}
	if _, e = s.UpdateFulfillment(ctx, "r", "", "admin", ClaimAction{Action: "complete", ExpectedRevision: &current, Delivery: delivery}); !errors.Is(e, draw.ErrConflict) {
		t.Fatalf("outdated completion after correction: %v", e)
	}
	if tx.record.Fulfillment.Delivery != newDelivery {
		t.Fatal("outdated completion overwrote correction")
	}
}
