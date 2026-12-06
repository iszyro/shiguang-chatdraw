package postgres

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
	"shiguang-chatdraw/internal/infrastructure/staticpages"
)

func TestFulfillmentPersistenceFiltersAndConcurrentCompletion(t *testing.T) {
	store := testStore(t)
	ctx := context.Background()
	service := application.Service{Store: store, Pages: staticpages.New(t.TempDir())}
	now := time.Now()
	c, e := service.Save(ctx, draw.Campaign{Name: "领奖流程", TemplateHTML: h5.DefaultTemplate, Mode: draw.Instant, StartsAt: now.Add(-time.Hour), EndsAt: now.Add(time.Hour), PerUserLimit: 1, Prizes: []draw.Prize{{Name: "礼品", Weight: 1, Stock: 10, DeliveryMethod: "shipping", ClaimFields: []draw.ClaimField{{ID: "address", Label: "收货地址", Type: "address", Required: true}}}}}, "admin", false)
	if e != nil {
		t.Fatal(e)
	}
	if e = service.Transition(ctx, c.ID, "publish", "admin"); e != nil {
		t.Fatal(e)
	}
	r, e := service.Participate(ctx, c.ID, "owner", "key", draw.Instant)
	if e != nil || r.FulfillmentStatus != "awaiting_submission" {
		t.Fatalf("draw: %+v %v", r, e)
	}
	check := func(status string, want int64) draw.Record {
		t.Helper()
		page, err := service.Records(ctx, application.Filter{CampaignID: c.ID, FulfillmentStatus: status, Limit: 10}, "owner")
		if err != nil || page.Total != want {
			t.Fatalf("filter %s: %+v %v", status, page, err)
		}
		if len(page.Items) > 0 {
			return page.Items[0]
		}
		return draw.Record{}
	}
	check("awaiting_submission", 1)
	exact, e := service.Records(ctx, application.Filter{Search: r.ID, Limit: 10}, "")
	if e != nil || exact.Total != 1 || exact.Items[0].ID != r.ID {
		t.Fatalf("record number search: %+v %v", exact, e)
	}
	if _, e = service.GetRecord(ctx, r.ID, "intruder"); !errors.Is(e, draw.ErrNotFound) {
		t.Fatalf("record ownership: %v", e)
	}
	own, e := service.GetRecord(ctx, r.ID, "owner")
	if e != nil || own.ID != r.ID {
		t.Fatalf("record detail: %+v %v", own, e)
	}

	if _, e = service.UpdateFulfillment(ctx, r.ID, "intruder", "intruder", application.ClaimAction{Action: "submit"}); !errors.Is(e, draw.ErrNotFound) {
		t.Fatal(e)
	}
	values := map[string]string{"address.recipient": "张三", "address.phone": "13800138000", "address.address": "上海测试路1号"}
	if _, e = service.UpdateFulfillment(ctx, r.ID, "owner", "owner", application.ClaimAction{Action: "submit", Values: values}); e != nil {
		t.Fatal(e)
	}
	persisted := check("awaiting_delivery", 1)
	if persisted.FulfillmentPrize == nil || persisted.Fulfillment.Values["address.recipient"] != "张三" {
		t.Fatalf("persistence: %+v", persisted)
	}
	if _, e = service.UpdateFulfillment(ctx, r.ID, "", "admin", application.ClaimAction{ExpectedRevision: &persisted.Fulfillment.Revision, Action: "return", Reason: "请完善门牌号"}); e != nil {
		t.Fatal(e)
	}
	check("needs_correction", 1)
	check("awaiting_delivery", 0)
	if _, e = service.UpdateFulfillment(ctx, r.ID, "owner", "owner", application.ClaimAction{Action: "submit", Values: values}); e != nil {
		t.Fatal(e)
	}
	persisted = check("awaiting_delivery", 1)
	delivery := draw.Delivery{Carrier: "顺丰", TrackingNumber: "SF123"}
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			_, err := service.UpdateFulfillment(ctx, r.ID, "", "admin", application.ClaimAction{ExpectedRevision: &persisted.Fulfillment.Revision, Action: "complete", Delivery: delivery})
			if err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	persisted = check("completed", 1)
	if persisted.ClaimedAt == nil || len(persisted.Fulfillment.History) != 4 {
		t.Fatalf("concurrent completion: %+v", persisted)
	}
	if _, e = service.UpdateFulfillment(ctx, r.ID, "owner", "owner", application.ClaimAction{Action: "submit", Values: values}); !errors.Is(e, draw.ErrState) {
		t.Fatalf("completed edit: %v", e)
	}
	delivery.TrackingNumber = "SF456"
	if _, e = service.UpdateFulfillment(ctx, r.ID, "", "admin", application.ClaimAction{ExpectedRevision: &persisted.Fulfillment.Revision, Action: "correct", Delivery: delivery}); e != nil {
		t.Fatal(e)
	}
	persisted = check("completed", 1)
	if len(persisted.Fulfillment.History) != 5 || persisted.Fulfillment.History[3].Delivery.TrackingNumber != "SF123" {
		t.Fatalf("history: %+v", persisted.Fulfillment.History)
	}
	page, e := service.Records(ctx, application.Filter{CampaignID: c.ID, Limit: 10}, "other-user")
	if e != nil || page.Total != 0 {
		t.Fatalf("personal data leak: %+v %v", page, e)
	}
}
