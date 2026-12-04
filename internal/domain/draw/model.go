package draw

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

var (
	ErrNotFound = errors.New("not_found")
	ErrInvalid  = errors.New("invalid_input")
	ErrState    = errors.New("invalid_state")
	ErrClosed   = errors.New("campaign_closed")
	ErrLimit    = errors.New("participation_limit")
	ErrBusy     = errors.New("inventory_busy")
)

type Mode string
type State string

const (
	Instant   Mode  = "instant"
	Scheduled Mode  = "scheduled"
	Draft     State = "draft"
	Active    State = "active"
	Paused    State = "paused"
	Completed State = "completed"
	Buckets         = 64
)

type Prize struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	ImageURL string `json:"image_url,omitempty"`
	Weight   int64  `json:"weight"`
	Stock    int64  `json:"stock"`
}

// Campaign is the aggregate root. Prize definitions become immutable on publication.
// Inventory and participation are separate consistency boundaries managed by a unit of work.
type Campaign struct {
	ID           string     `json:"id"`
	Name         string     `json:"name"`
	Description  string     `json:"description"`
	TemplateHTML string     `json:"template_html,omitempty"`
	Mode         Mode       `json:"mode"`
	State        State      `json:"state"`
	StartsAt     time.Time  `json:"starts_at"`
	EndsAt       time.Time  `json:"ends_at"`
	DrawAt       *time.Time `json:"draw_at"`
	PerUserLimit int        `json:"per_user_limit"`
	MissWeight   int64      `json:"miss_weight"`
	Prizes       []Prize    `json:"prizes"`
	CreatedAt    time.Time  `json:"created_at"`
}

func (c Campaign) Validate() error {
	invalid := func(s string) error { return fmt.Errorf("%w: %s", ErrInvalid, s) }
	if strings.TrimSpace(c.Name) == "" || len(c.Name) > 200 || len(c.Description) > 4000 {
		return invalid("活动名称或说明不合法")
	}
	if c.Mode != Instant && c.Mode != Scheduled {
		return invalid("开奖模式不合法")
	}
	if c.StartsAt.IsZero() || !c.EndsAt.After(c.StartsAt) {
		return invalid("结束时间必须晚于开始时间")
	}
	if c.PerUserLimit < 1 || c.PerUserLimit > 100 {
		return invalid("每人次数须在 1 到 100 之间")
	}
	if len(c.Prizes) < 1 || len(c.Prizes) > 50 {
		return invalid("请设置 1 到 50 个奖项")
	}
	if c.MissWeight < 0 || c.MissWeight > 1_000_000_000 {
		return invalid("未中奖权重不合法")
	}
	if c.Mode == Scheduled && (c.DrawAt == nil || c.DrawAt.Before(c.EndsAt) || c.PerUserLimit != 1) {
		return invalid("定时开奖须在报名结束后，每人限报名一次")
	}
	var stock, weight int64
	for _, p := range c.Prizes {
		if strings.TrimSpace(p.Name) == "" || len(p.Name) > 200 || p.Stock < 1 || p.Stock > 1_000_000_000 || p.Weight < 0 || p.Weight > 1_000_000_000 {
			return invalid("奖项名称、库存或权重不合法")
		}
		if p.ImageURL != "" {
			u, err := url.Parse(p.ImageURL)
			if err != nil || len(p.ImageURL) > 2048 || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || strings.ContainsAny(p.ImageURL, " \t\r\n") {
				return invalid("奖品首图 URL 须为有效的 HTTP 或 HTTPS 地址，且不超过 2048 字节")
			}
		}
		stock += p.Stock
		weight += p.Weight
	}
	if c.Mode == Instant && weight+c.MissWeight == 0 {
		return invalid("总权重必须大于零")
	}
	if c.Mode == Scheduled && stock > 100_000 {
		return invalid("首版定时开奖总名额上限为 100000")
	}
	return nil
}

func (c Campaign) CanParticipate(now time.Time, mode Mode) error {
	if c.Mode != mode {
		return fmt.Errorf("%w: 请使用与活动模式匹配的参与接口", ErrInvalid)
	}
	if c.State != Active || now.Before(c.StartsAt) || !now.Before(c.EndsAt) {
		return ErrClosed
	}
	return nil
}

func (c *Campaign) Transition(action string, now time.Time) error {
	switch action {
	case "publish":
		if c.State != Draft {
			return ErrState
		}
		if err := c.Validate(); err != nil {
			return err
		}
		if !c.EndsAt.After(now) {
			return fmt.Errorf("%w: 活动已过期", ErrInvalid)
		}
		c.State = Active
	case "pause":
		if c.State != Active || !c.EndsAt.After(now) {
			return ErrState
		}
		c.State = Paused
	case "resume":
		if c.State != Paused || !c.EndsAt.After(now) {
			return ErrState
		}
		c.State = Active
	case "close":
		if c.Mode != Instant || (c.State != Active && c.State != Paused) {
			return ErrState
		}
		c.State = Completed
	default:
		return ErrInvalid
	}
	return nil
}

type Record struct {
	ID             string     `json:"id"`
	CampaignID     string     `json:"campaign_id"`
	CampaignName   string     `json:"campaign_name"`
	UserID         string     `json:"user_id"`
	IdempotencyKey string     `json:"idempotency_key"`
	Status         string     `json:"status"`
	PrizeID        *string    `json:"prize_id"`
	PrizeName      *string    `json:"prize_name"`
	CreatedAt      time.Time  `json:"created_at"`
	DecidedAt      *time.Time `json:"decided_at"`
	ClaimedAt      *time.Time `json:"claimed_at"`
}

// PhaseAt separates publication state from the time-dependent activity phase.
func (c Campaign) PhaseAt(now time.Time) string {
	if c.State == Draft {
		return "draft"
	}
	if c.State == Completed {
		return "ended"
	}
	if !now.Before(c.EndsAt) {
		if c.Mode == Scheduled {
			return "awaiting_draw"
		}
		return "ended"
	}
	if c.State == Paused {
		return "paused"
	}
	if now.Before(c.StartsAt) {
		return "upcoming"
	}
	return "ongoing"
}
