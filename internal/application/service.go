package application

import (
	"context"
	"fmt"
	"strings"
	"time"

	"shiguang-chatdraw/internal/domain/draw"
)

type CampaignView struct {
	draw.Campaign
	Phase      string           `json:"phase"`
	Entries    int64            `json:"entries"`
	Winners    int64            `json:"winners"`
	Remaining  int64            `json:"remaining"`
	Inventory  map[string]int64 `json:"inventory"`
	ServerTime *time.Time       `json:"server_time,omitempty"`
}
type Page[T any] struct {
	Items      []T        `json:"items"`
	Total      int64      `json:"total"`
	ServerTime *time.Time `json:"server_time,omitempty"`
}
type Filter struct {
	CampaignID, Status, Search string
	Limit, Offset              int
	PublicOnly                 bool
}
type Day struct {
	Date    string `json:"date"`
	Entries int64  `json:"entries"`
	Winners int64  `json:"winners"`
}
type Overview struct {
	Campaigns int64 `json:"campaigns"`
	Active    int64 `json:"active"`
	Entries   int64 `json:"entries"`
	Winners   int64 `json:"winners"`
	Unclaimed int64 `json:"unclaimed"`
	Days      []Day `json:"days"`
}
type Audit struct {
	ID        int64     `json:"id"`
	Actor     string    `json:"actor"`
	Action    string    `json:"action"`
	Target    string    `json:"target"`
	CreatedAt time.Time `json:"created_at"`
}

// Store is the application's unit-of-work port. Implementations must commit
// participation, quota, inventory and result atomically, including idempotency.
type Store interface {
	SaveCampaign(context.Context, draw.Campaign, string, bool) (draw.Campaign, error)
	GetCampaign(context.Context, string) (CampaignView, error)
	Campaigns(context.Context, Filter) (Page[CampaignView], error)
	Transition(context.Context, string, string, string) error
	Participate(context.Context, string, string, string, draw.Mode) (draw.Record, error)
	Records(context.Context, Filter, string) (Page[draw.Record], error)
	Claim(context.Context, string, string) error
	Overview(context.Context) (Overview, error)
	Audits(context.Context, Filter) (Page[Audit], error)
	SettleDue(context.Context) (bool, error)
}
type Service struct{ Store Store }

func (s Service) Save(ctx context.Context, c draw.Campaign, actor string, update bool) (draw.Campaign, error) {
	if err := c.Validate(); err != nil {
		return c, err
	}
	return s.Store.SaveCampaign(ctx, c, actor, update)
}
func (s Service) Participate(ctx context.Context, id, user, key string, mode draw.Mode) (draw.Record, error) {
	if strings.TrimSpace(user) == "" || len(user) > 128 || strings.TrimSpace(key) == "" || len(key) > 128 {
		return draw.Record{}, fmt.Errorf("%w: 用户 ID 和 Idempotency-Key 必填且不超过 128 字节", draw.ErrInvalid)
	}
	return s.Store.Participate(ctx, id, user, key, mode)
}
