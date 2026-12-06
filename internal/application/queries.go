package application

import (
	"context"
	"time"

	"shiguang-chatdraw/internal/domain/draw"
)

func campaignView(v CampaignView) CampaignView {
	if v.ServerTime != nil {
		v.Phase = v.Campaign.PhaseAt(*v.ServerTime)
	}
	if v.State == draw.Draft {
		if v.Inventory == nil {
			v.Inventory = make(map[string]int64)
		}
		for _, p := range v.Prizes {
			v.Inventory[p.ID] = p.Stock
			v.Remaining += p.Stock
		}
	}
	return v
}
func (s Service) GetCampaign(ctx context.Context, id string) (CampaignView, error) {
	v, err := s.Store.GetCampaign(ctx, id)
	if err != nil {
		return v, err
	}
	return campaignView(v), nil
}
func (s Service) PublicCampaign(ctx context.Context, id string) (CampaignView, error) {
	v, err := s.GetCampaign(ctx, id)
	if err == nil && v.State == draw.Draft {
		err = draw.ErrNotFound
	}
	v.TemplateHTML = ""
	return v, err
}
func (s Service) Campaigns(ctx context.Context, f Filter) (Page[CampaignView], error) {
	page, err := s.Store.Campaigns(ctx, f)
	if err != nil {
		return page, err
	}
	for i, v := range page.Items {
		v.TemplateHTML = ""
		page.Items[i] = campaignView(v)
	}
	if f.PublicOnly {
		now := time.Now().UTC()
		page.ServerTime = &now
	}
	return page, nil
}
func (s Service) Records(ctx context.Context, f Filter, user string) (Page[draw.Record], error) {
	return s.Store.Records(ctx, f, user)
}
func (s Service) Overview(ctx context.Context) (Overview, error) { return s.Store.Overview(ctx) }
func (s Service) Audits(ctx context.Context, f Filter) (Page[Audit], error) {
	return s.Store.Audits(ctx, f)
}

type ParticipationStatus struct {
	Used         int64        `json:"used"`
	Remaining    int64        `json:"remaining"`
	LatestRecord *draw.Record `json:"latest_record"`
}

func (s Service) ParticipationStatus(ctx context.Context, id, user string) (ParticipationStatus, error) {
	c, err := s.PublicCampaign(ctx, id)
	if err != nil {
		return ParticipationStatus{}, err
	}
	records, err := s.Store.Records(ctx, Filter{CampaignID: c.ID, Limit: 1}, user)
	if err != nil {
		return ParticipationStatus{}, err
	}
	status := ParticipationStatus{Used: records.Total, Remaining: max(int64(c.PerUserLimit)-records.Total, 0)}
	if len(records.Items) > 0 {
		status.LatestRecord = &records.Items[0]
	}
	return status, nil
}

// GetRecord returns only the requested record, with ownership enforced in the query.
func (s Service) GetRecord(ctx context.Context, id, user string) (draw.Record, error) {
	page, err := s.Store.Records(ctx, Filter{RecordID: id, Limit: 1}, user)
	if err != nil {
		return draw.Record{}, err
	}
	if len(page.Items) != 1 {
		return draw.Record{}, draw.ErrNotFound
	}
	return page.Items[0], nil
}
