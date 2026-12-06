package application

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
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
	CampaignID, Status, Search, FulfillmentStatus, RecordID string
	Limit, Offset                                           int
	PublicOnly                                              bool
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

// Store supplies reads and atomic units of work. Business decisions belong to Service;
// adapters implement locking, persistence and rollback behind Transaction.
type Store interface {
	Transaction(context.Context, func(Transaction) error) error
	SettleDue(context.Context, func(Transaction, draw.Campaign) error) (bool, error)
	GetCampaign(context.Context, string) (CampaignView, error)
	Campaigns(context.Context, Filter) (Page[CampaignView], error)
	Records(context.Context, Filter, string) (Page[draw.Record], error)
	Overview(context.Context) (Overview, error)
	Audits(context.Context, Filter) (Page[Audit], error)
}

// Transaction operations share one commit. Campaign locks serialize configuration
// changes with participation; LockParticipant serializes quota and replay checks.
type Transaction interface {
	Now(context.Context) (time.Time, error)
	Campaign(context.Context, string, bool) (draw.Campaign, error)
	SaveCampaign(context.Context, draw.Campaign, bool) error
	SetState(context.Context, string, draw.State) error
	InitInventory(context.Context, draw.Campaign) error
	Audit(context.Context, string, string, string) error
	LockParticipant(context.Context, string, string) error
	FindParticipation(context.Context, string, string, string) (draw.Record, error)
	UseQuota(context.Context, string, string, int) error
	TakeStock(context.Context, string) (bool, error)
	InsertRecord(context.Context, draw.Record) error
	Record(context.Context, string) (draw.Record, error)
	SaveFulfillment(context.Context, draw.Record) error
	PendingRecords(context.Context, string, func(string) error) error
	LosePending(context.Context, string) error
	Award(context.Context, []string, draw.Prize) error
	SetStock(context.Context, string, int64) error
	CompleteSettlement(context.Context, string) error
}

// PageFiles publishes artifacts separately from template source persistence.
type PageFiles interface {
	Exists(string) (bool, error)
	Remove(string) error
	Write(context.Context, string, string) (func(bool) error, error)
}

var ErrCommitUnknown = errors.New("transaction commit outcome unknown")

type Service struct {
	Store Store
	Pages PageFiles
}

func (s Service) Save(ctx context.Context, c draw.Campaign, actor string, update bool) (draw.Campaign, error) {
	if len(c.TemplateHTML) > h5.MaxTemplateBytes {
		return c, fmt.Errorf("%w: 模板不得超过 256 KiB", draw.ErrInvalid)
	}
	if err := c.Validate(); err != nil {
		return c, err
	}
	err := s.Store.Transaction(ctx, func(tx Transaction) error {
		if update {
			old, err := tx.Campaign(ctx, c.ID, true)
			if err != nil {
				return err
			}
			if old.State != draw.Draft {
				return draw.ErrState
			}
			c.CreatedAt = old.CreatedAt
		} else {
			c.ID = newID()
			c.CreatedAt = time.Now().UTC()
		}
		c.State = draw.Draft
		c.Prizes = append([]draw.Prize(nil), c.Prizes...)
		for i := range c.Prizes {
			c.Prizes[i].ID = newID()
		}
		if err := tx.SaveCampaign(ctx, c, update); err != nil {
			return err
		}
		action := "campaign.create"
		if update {
			action = "campaign.update"
		}
		return tx.Audit(ctx, actor, action, c.ID)
	})
	return c, err
}

func (s Service) Transition(ctx context.Context, id, action, actor string) error {
	var undo func(bool) error
	err := s.Store.Transaction(ctx, func(tx Transaction) error {
		c, err := tx.Campaign(ctx, id, true)
		if err != nil {
			return err
		}
		now, err := tx.Now(ctx)
		if err != nil {
			return err
		}
		if err = c.Transition(action, now); err != nil {
			return err
		}
		var html string
		if action == "publish" {
			if s.Pages == nil {
				return fmt.Errorf("H5 page files are not configured")
			}
			html, err = h5.Render(c, h5.Options{})
			if err != nil {
				return err
			}
			if err = tx.InitInventory(ctx, c); err != nil {
				return err
			}
		}
		if err = tx.SetState(ctx, id, c.State); err != nil {
			return err
		}
		if err = tx.Audit(ctx, actor, "campaign."+action, id); err != nil {
			return err
		}
		if action == "publish" {
			// The campaign lock confirms this is still a draft in the database.
			// Remove an artifact left by an interrupted, rolled-back publication.
			if err = s.Pages.Remove(id); err != nil {
				return err
			}
			undo, err = s.Pages.Write(ctx, id, html)
			if err != nil {
				return err
			}
		}
		return nil
	})
	return s.finishPageWrite(id, err, undo)
}

func (s Service) finishPageWrite(id string, err error, undo func(bool) error) error {
	// A lost commit acknowledgement may mean the campaign is already published.
	// Keep the complete artifact; a retry or explicit backfill reconciles the database state.
	if undo == nil {
		return err
	}
	if err == nil || errors.Is(err, ErrCommitUnknown) {
		if cleanupErr := undo(true); cleanupErr != nil {
			return errors.Join(err, cleanupErr)
		}
		return err
	}
	// Reacquire the campaign lock before touching the artifact: another
	// publisher may already have retried after the failed commit released it.
	cleanupCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	cleanupErr := s.Store.Transaction(cleanupCtx, func(tx Transaction) error {
		if _, e := tx.Campaign(cleanupCtx, id, true); e != nil {
			return e
		}
		return undo(false)
	})
	if cleanupErr != nil {
		return errors.Join(err, fmt.Errorf("remove unpublished H5 file: %w", cleanupErr))
	}
	return err
}

// BackfillPages is an explicit one-off operation. Existing files are preserved;
// historical published campaigns without a source receive the default template.
func (s Service) BackfillPages(ctx context.Context) error {
	if s.Pages == nil {
		return fmt.Errorf("H5 page files are not configured")
	}
	for offset := 0; ; offset += 100 {
		page, err := s.Store.Campaigns(ctx, Filter{Limit: 100, Offset: offset})
		if err != nil {
			return err
		}
		for _, item := range page.Items {
			var undo func(bool) error
			err = s.Store.Transaction(ctx, func(tx Transaction) error {
				c, e := tx.Campaign(ctx, item.ID, true)
				if e != nil {
					return e
				}
				if c.State == draw.Draft {
					return s.Pages.Remove(c.ID)
				}
				exists, e := s.Pages.Exists(c.ID)
				if e != nil {
					return e
				}
				if exists {
					return nil
				}
				if strings.TrimSpace(c.TemplateHTML) == "" {
					c.TemplateHTML = h5.DefaultTemplate
					if e = tx.SaveCampaign(ctx, c, true); e != nil {
						return e
					}
				}
				html, e := h5.Render(c, h5.Options{})
				if e != nil {
					return e
				}
				undo, e = s.Pages.Write(ctx, c.ID, html)
				return e
			})
			if err = s.finishPageWrite(item.ID, err, undo); err != nil {
				return err
			}
		}
		if len(page.Items) < 100 {
			return nil
		}
	}
}

func (s Service) Participate(ctx context.Context, id, user, key string, mode draw.Mode) (r draw.Record, err error) {
	if strings.TrimSpace(user) == "" || len(user) > 128 || strings.TrimSpace(key) == "" || len(key) > 128 {
		return r, fmt.Errorf("%w: 用户 ID 和 Idempotency-Key 必填且不超过 128 字节", draw.ErrInvalid)
	}
	id = strings.ToLower(id)
	err = s.Store.Transaction(ctx, func(tx Transaction) error {
		if e := tx.LockParticipant(ctx, id, user); e != nil {
			return e
		}
		c, e := tx.Campaign(ctx, id, false)
		if e != nil {
			return e
		}
		if c.Mode != mode {
			return draw.ErrInvalid
		}
		r, e = tx.FindParticipation(ctx, id, user, key)
		if e == nil {
			return nil
		}
		if !errors.Is(e, draw.ErrNotFound) {
			return e
		}
		now, e := tx.Now(ctx)
		if e != nil {
			return e
		}
		if e = c.CanParticipate(now, mode); e != nil {
			return e
		}
		if e = tx.UseQuota(ctx, id, user, c.PerUserLimit); e != nil {
			return e
		}
		r = draw.Record{ID: newID(), CampaignID: id, CampaignName: c.Name, UserID: user, IdempotencyKey: key, Status: "pending", CreatedAt: now}
		if mode == draw.Instant {
			r.Status, r.DecidedAt = "lost", &now
			sampler, e := samplerFor(c)
			if e != nil {
				return e
			}
			index, e := sampler.Pick(draw.SecureRandom)
			if e != nil {
				return e
			}
			if index >= 0 {
				p := c.Prizes[index]
				ok, e := tx.TakeStock(ctx, p.ID)
				if e != nil {
					return e
				}
				if ok {
					r.Status, r.PrizeID, r.PrizeName = "won", &p.ID, &p.Name
					r.FulfillmentPrize = &p
					r.RefreshFulfillmentStatus()
				}
			}
		}
		return tx.InsertRecord(ctx, r)
	})
	return r, err
}

// Claim is retained as the onsite fulfillment operation; it cannot bypass claim validation.
func (s Service) Claim(ctx context.Context, id, actor string, revision *int64) error {
	_, err := s.UpdateFulfillment(ctx, id, "", actor, ClaimAction{Action: "complete", ExpectedRevision: revision})
	return err
}
