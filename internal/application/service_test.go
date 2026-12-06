package application

import (
	"context"
	"errors"
	"testing"
	"time"

	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
)

type useCaseStore struct {
	Store
	tx        *useCaseTx
	due       draw.Campaign
	commitErr error
}

func (s *useCaseStore) Transaction(_ context.Context, fn func(Transaction) error) error {
	before := *s.tx
	err := fn(s.tx)
	if err == nil {
		err = s.commitErr
	}
	if err != nil && !errors.Is(err, ErrCommitUnknown) {
		*s.tx = before
	}
	return err
}
func (s *useCaseStore) SettleDue(_ context.Context, fn func(Transaction, draw.Campaign) error) (bool, error) {
	err := fn(s.tx, s.due)
	return err == nil, err
}

type useCaseTx struct {
	Transaction // Unexpected persistence operations fail the test through a nil call.
	campaign    draw.Campaign
	now         time.Time
	replay      draw.Record
	stock       bool
	stockErr    error
	record      draw.Record
	audits      []string
	quota       int
	pending     []string
	awards      map[string][]string
	remaining   map[string]int64
	completed   bool
	inventory   bool
}

func (t *useCaseTx) Campaign(context.Context, string, bool) (draw.Campaign, error) {
	return t.campaign, nil
}
func (t *useCaseTx) Now(context.Context) (time.Time, error)                { return t.now, nil }
func (t *useCaseTx) LockParticipant(context.Context, string, string) error { return nil }
func (t *useCaseTx) FindParticipation(context.Context, string, string, string) (draw.Record, error) {
	if t.replay.ID != "" {
		return t.replay, nil
	}
	return draw.Record{}, draw.ErrNotFound
}
func (t *useCaseTx) UseQuota(_ context.Context, _, _ string, limit int) error {
	if t.quota >= limit {
		return draw.ErrLimit
	}
	t.quota++
	return nil
}
func (t *useCaseTx) TakeStock(context.Context, string) (bool, error)        { return t.stock, t.stockErr }
func (t *useCaseTx) InsertRecord(_ context.Context, r draw.Record) error    { t.record = r; return nil }
func (t *useCaseTx) Record(context.Context, string) (draw.Record, error)    { return t.record, nil }
func (t *useCaseTx) SaveFulfillment(_ context.Context, r draw.Record) error { t.record = r; return nil }
func (t *useCaseTx) Audit(_ context.Context, _, action, _ string) error {
	t.audits = append(t.audits, action)
	return nil
}
func (t *useCaseTx) SaveCampaign(_ context.Context, c draw.Campaign, _ bool) error {
	t.campaign = c
	return nil
}
func (t *useCaseTx) InitInventory(context.Context, draw.Campaign) error {
	t.inventory = true
	return nil
}
func (t *useCaseTx) SetState(_ context.Context, _ string, state draw.State) error {
	t.campaign.State = state
	return nil
}
func (t *useCaseTx) PendingRecords(_ context.Context, _ string, visit func(string) error) error {
	for _, id := range t.pending {
		if err := visit(id); err != nil {
			return err
		}
	}
	return nil
}
func (t *useCaseTx) LosePending(context.Context, string) error { return nil }
func (t *useCaseTx) Award(_ context.Context, ids []string, p draw.Prize) error {
	t.awards[p.ID] = append([]string(nil), ids...)
	return nil
}
func (t *useCaseTx) SetStock(_ context.Context, id string, n int64) error {
	t.remaining[id] = n
	return nil
}
func (t *useCaseTx) CompleteSettlement(context.Context, string) error { t.completed = true; return nil }

func testUseCase() (Service, *useCaseTx) {
	now := time.Now().UTC()
	tx := &useCaseTx{
		now: now, stock: true,
		campaign: draw.Campaign{ID: "campaign", Name: "活动", TemplateHTML: h5.DefaultTemplate, State: draw.Active, Mode: draw.Instant, StartsAt: now.Add(-time.Hour), EndsAt: now.Add(time.Hour), PerUserLimit: 1, Prizes: []draw.Prize{{ID: "prize", Name: "奖品", Stock: 2, Weight: 1}}},
		awards:   map[string][]string{}, remaining: map[string]int64{},
	}
	return Service{Store: &useCaseStore{tx: tx}, Pages: &memoryPages{}}, tx
}

func TestParticipationReplayPrecedesWindowAndQuotaChecks(t *testing.T) {
	s, tx := testUseCase()
	tx.campaign.State = draw.Completed
	tx.quota = 1
	tx.replay = draw.Record{ID: "original", Status: "won"}
	r, err := s.Participate(context.Background(), "CAMPAIGN", "user", "key", draw.Instant)
	if err != nil || r.ID != "original" || tx.quota != 1 || tx.record.ID != "" {
		t.Fatalf("replay changed participation: %+v %v", r, err)
	}
	if _, err = s.Participate(context.Background(), "campaign", "user", "key", draw.Scheduled); !errors.Is(err, draw.ErrInvalid) {
		t.Fatalf("mode mismatch replay: %v", err)
	}
}
func TestInstantDrawUsesStockResult(t *testing.T) {
	for _, tc := range []struct {
		name   string
		stock  bool
		err    error
		status string
	}{
		{"available", true, nil, "won"}, {"exhausted", false, nil, "lost"}, {"contended", false, draw.ErrBusy, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, tx := testUseCase()
			tx.stock, tx.stockErr = tc.stock, tc.err
			r, err := s.Participate(context.Background(), "campaign", "user", "key", draw.Instant)
			if !errors.Is(err, tc.err) {
				t.Fatalf("error: %v", err)
			}
			if tc.err != nil {
				if tx.record.ID != "" {
					t.Fatal("saved a result despite stock contention")
				}
				return
			}
			if r.Status != tc.status || r.DecidedAt == nil || tx.quota != 1 || tx.record.ID != r.ID {
				t.Fatalf("unexpected result: %+v", r)
			}
			if (r.PrizeID != nil) != tc.stock {
				t.Fatalf("unexpected prize: %+v", r)
			}
		})
	}
}
func TestParticipationRejectsClosedAndExhaustedQuota(t *testing.T) {
	s, tx := testUseCase()
	tx.campaign.State = draw.Paused
	if _, err := s.Participate(context.Background(), "campaign", "user", "key", draw.Instant); !errors.Is(err, draw.ErrClosed) {
		t.Fatalf("paused participation: %v", err)
	}
	if tx.quota != 0 {
		t.Fatal("closed activity consumed quota")
	}
	tx.campaign.State, tx.quota = draw.Active, 1
	if _, err := s.Participate(context.Background(), "campaign", "user", "key", draw.Instant); !errors.Is(err, draw.ErrLimit) {
		t.Fatalf("quota: %v", err)
	}
	if tx.record.ID != "" {
		t.Fatal("rejected participation saved a result")
	}
}
func TestCampaignLifecycleAndPublishedRules(t *testing.T) {
	s, tx := testUseCase()
	c := tx.campaign
	if _, err := s.Save(context.Background(), c, "admin", true); !errors.Is(err, draw.ErrState) {
		t.Fatalf("published rules editable: %v", err)
	}
	saved, err := s.Save(context.Background(), c, "admin", false)
	if err != nil || saved.State != draw.Draft || saved.ID == c.ID || saved.Prizes[0].ID == c.Prizes[0].ID {
		t.Fatalf("new campaign: %+v %v", saved, err)
	}
	if err = s.Transition(context.Background(), saved.ID, "publish", "admin"); err != nil {
		t.Fatal(err)
	}
	if tx.campaign.State != draw.Active || !tx.inventory || len(tx.audits) != 2 {
		t.Fatalf("publication: %+v", tx)
	}
}
func TestClaimIsIdempotentAndRequiresWinningRecord(t *testing.T) {
	s, tx := testUseCase()
	tx.record = draw.Record{ID: "record", Status: "lost"}
	if err := s.Claim(context.Background(), "record", "admin", new(int64)); !errors.Is(err, draw.ErrState) {
		t.Fatal(err)
	}
	tx.record.Status = "won"
	tx.record.PrizeID = &tx.campaign.Prizes[0].ID
	for range 2 {
		if err := s.Claim(context.Background(), "record", "admin", new(int64)); err != nil {
			t.Fatal(err)
		}
	}
	if tx.record.ClaimedAt == nil || len(tx.audits) != 1 {
		t.Fatalf("duplicate claim audit: %+v", tx.audits)
	}
}
func TestScheduledSettlementAssignsUniqueWinnersAndPreservesUnusedStock(t *testing.T) {
	for _, participants := range [][]string{nil, {"a", "b"}, {"a", "b", "c", "d", "e"}} {
		s, tx := testUseCase()
		c := tx.campaign
		c.Mode = draw.Scheduled
		c.Prizes = []draw.Prize{{ID: "first", Stock: 2}, {ID: "second", Stock: 1}}
		s.Store.(*useCaseStore).due = c
		tx.pending = participants
		ok, err := s.SettleDue(context.Background())
		if err != nil || !ok || !tx.completed {
			t.Fatalf("settlement: %v", err)
		}
		seen := map[string]bool{}
		for _, p := range c.Prizes {
			ids := tx.awards[p.ID]
			if int64(len(ids))+tx.remaining[p.ID] != p.Stock {
				t.Fatal("stock conservation failed")
			}
			for _, id := range ids {
				if seen[id] {
					t.Fatal("duplicate winner", id)
				}
				seen[id] = true
			}
		}
		if len(seen) != min(len(participants), 3) {
			t.Fatalf("winner count: %d", len(seen))
		}
	}
}

func TestPublishRejectsMissingOrBrokenTemplateBeforeInventory(t *testing.T) {
	for _, source := range []string{"", "{{", "<head></head><body>{{.Campaign.Missing}}</body>"} {
		s, tx := testUseCase()
		tx.campaign.State = draw.Draft
		tx.campaign.TemplateHTML = source
		if err := s.Transition(context.Background(), tx.campaign.ID, "publish", "admin"); !errors.Is(err, draw.ErrInvalid) {
			t.Fatal(err)
		}
		if tx.inventory || tx.campaign.State != draw.Draft || s.Pages.(*memoryPages).html != "" || len(tx.audits) != 0 {
			t.Fatal("failed generation changed publication state")
		}
	}
	s, tx := testUseCase()
	tx.campaign.State = draw.Draft
	s.Pages.(*memoryPages).err = errors.New("storage unavailable")
	if err := s.Transition(context.Background(), tx.campaign.ID, "publish", "admin"); !errors.Is(err, s.Pages.(*memoryPages).err) {
		t.Fatal(err)
	}
	if tx.inventory || tx.campaign.State != draw.Draft {
		t.Fatal("page storage failure published campaign")
	}
}

type memoryPages struct {
	html string
	err  error
}

func (p *memoryPages) Exists(string) (bool, error) { return p.html != "", nil }
func (p *memoryPages) Remove(string) error         { p.html = ""; return nil }
func (p *memoryPages) Write(_ context.Context, _ string, html string) (func(bool) error, error) {
	if p.err != nil {
		return nil, p.err
	}
	p.html = html
	return func(keep bool) error {
		if !keep {
			p.html = ""
		}
		return nil
	}, nil
}
func TestPageCleanupAfterCommitFailure(t *testing.T) {
	for _, uncertain := range []bool{false, true} {
		s, tx := testUseCase()
		tx.campaign.State = draw.Draft
		if uncertain {
			s.Store.(*useCaseStore).commitErr = ErrCommitUnknown
		} else {
			s.Store.(*useCaseStore).commitErr = errors.New("rollback")
		}
		if err := s.Transition(context.Background(), tx.campaign.ID, "publish", "admin"); err == nil {
			t.Fatal("expected commit error")
		}
		exists := s.Pages.(*memoryPages).html != ""
		if exists != uncertain {
			t.Fatalf("commit uncertain=%v, file retained=%v", uncertain, exists)
		}
	}
}
