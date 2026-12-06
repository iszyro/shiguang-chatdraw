package postgres

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
	"shiguang-chatdraw/internal/infrastructure/staticpages"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set TEST_DATABASE_URL to run real PostgreSQL concurrency tests")
	}
	ctx := context.Background()
	base, e := Open(ctx, dsn, 32)
	if e != nil {
		t.Fatal(e)
	}
	schema := "test_" + fmt.Sprintf("%d", time.Now().UnixNano())
	if _, e = base.Pool.Exec(ctx, "CREATE SCHEMA "+schema); e != nil {
		base.Pool.Close()
		t.Fatal(e)
	}
	u, e := url.Parse(dsn)
	if e != nil {
		t.Fatal(e)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	s, e := Open(ctx, u.String(), 32)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		s.Pool.Close()
		_, _ = base.Pool.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
		base.Pool.Close()
	})
	if e = s.Migrate(ctx); e != nil {
		t.Fatal(e)
	}
	if e = s.Migrate(ctx); e != nil {
		t.Fatal("migration not idempotent", e)
	}
	return s
}
func newCampaign(t *testing.T, s *Store, mode draw.Mode, stock int64, limit int) draw.Campaign {
	t.Helper()
	now := time.Now()
	drawAt := now.Add(2 * time.Hour)
	c, e := (application.Service{Store: s}).Save(context.Background(), draw.Campaign{Name: "并发验证", TemplateHTML: h5.DefaultTemplate, Description: "真实 PostgreSQL", Mode: mode, StartsAt: now.Add(-time.Hour), EndsAt: now.Add(time.Hour), DrawAt: &drawAt, PerUserLimit: limit, Prizes: []draw.Prize{{Name: "一等奖", Stock: stock, Weight: 1}}}, "test", false)
	if e != nil {
		t.Fatal(e)
	}
	if e = (application.Service{Store: s, Pages: staticpages.New(t.TempDir())}).Transition(context.Background(), c.ID, "publish", "test"); e != nil {
		t.Fatal(e)
	}
	return c
}
func participate(s *Store, c draw.Campaign, user, key string) (draw.Record, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	for attempt := 0; attempt < 100; attempt++ {
		r, e := (application.Service{Store: s}).Participate(ctx, c.ID, user, key, c.Mode)
		if !errors.Is(e, draw.ErrBusy) {
			return r, e
		}
		time.Sleep(time.Duration(attempt+1) * time.Millisecond)
	}
	return draw.Record{}, draw.ErrBusy
}
func TestConcurrentDrawNoOversell(t *testing.T) {
	s := testStore(t)
	c := newCampaign(t, s, draw.Instant, 75, 1)
	const total = 384
	var wins atomic.Int64
	var wg sync.WaitGroup
	started := time.Now()
	for i := range total {
		wg.Go(func() {
			r, e := participate(s, c, fmt.Sprintf("user-%d", i), "first")
			if e != nil {
				t.Errorf("draw %d: %v", i, e)
				return
			}
			if r.Status == "won" {
				wins.Add(1)
			}
		})
	}
	wg.Wait()
	if wins.Load() != 75 {
		t.Fatalf("winners=%d want75", wins.Load())
	}
	v, e := (application.Service{Store: s}).GetCampaign(context.Background(), c.ID)
	if e != nil {
		t.Fatal(e)
	}
	if v.Remaining != 0 || v.Entries != total || v.Winners != 75 {
		t.Fatalf("inconsistent view: %+v", v)
	}
	var used int
	if e = s.Pool.QueryRow(context.Background(), "SELECT sum(used) FROM participation_quotas WHERE campaign_id=$1", c.ID).Scan(&used); e != nil {
		t.Fatal(e)
	}
	if used != total {
		t.Fatalf("used=%d", used)
	}
	t.Logf("%d concurrent successful draws in %s (%.0f completed draws/s, local correctness test, not production capacity)", total, time.Since(started), float64(total)/time.Since(started).Seconds())
}
func TestConcurrentIdempotencyAndQuota(t *testing.T) {
	s := testStore(t)
	c := newCampaign(t, s, draw.Instant, 100, 3)
	ids := make(chan string, 64)
	var wg sync.WaitGroup
	for range 64 {
		wg.Go(func() {
			r, e := participate(s, c, "same-user", "same-key")
			if e != nil {
				t.Error(e)
				return
			}
			ids <- r.ID
		})
	}
	wg.Wait()
	close(ids)
	first := ""
	for id := range ids {
		if first == "" {
			first = id
		}
		if id != first {
			t.Fatal("duplicate result for same key")
		}
	}
	var success atomic.Int64
	for i := range 32 {
		wg.Go(func() {
			_, e := participate(s, c, "same-user", fmt.Sprint(i))
			if e == nil {
				success.Add(1)
			} else if !errors.Is(e, draw.ErrLimit) {
				t.Error(e)
			}
		})
	}
	wg.Wait()
	if success.Load() != 2 {
		t.Fatalf("extra draws=%d want2", success.Load())
	}
	if e := (application.Service{Store: s}).Transition(context.Background(), c.ID, "close", "test"); e != nil {
		t.Fatal(e)
	}
	r, e := participate(s, c, "same-user", "same-key")
	if e != nil || r.ID != first {
		t.Fatalf("retry after close: %v %+v", e, r)
	}
	v, e := (application.Service{Store: s}).GetCampaign(context.Background(), c.ID)
	if e != nil {
		t.Fatal(e)
	}
	if v.Remaining != 97 || v.Entries != 3 {
		t.Fatalf("duplicate stock/quota deduction: %+v", v)
	}
}
func TestLockedStockRollsBackQuota(t *testing.T) {
	s := testStore(t)
	c := newCampaign(t, s, draw.Instant, 1, 1)
	ctx := context.Background()
	lock, e := s.Pool.Begin(ctx)
	if e != nil {
		t.Fatal(e)
	}
	defer rollback(lock)
	if _, e = lock.Exec(ctx, "UPDATE inventory SET remaining=remaining WHERE campaign_id=$1", c.ID); e != nil {
		t.Fatal(e)
	}
	if _, e = (application.Service{Store: s}).Participate(ctx, c.ID, "locked-user", "retry", c.Mode); !errors.Is(e, draw.ErrBusy) {
		t.Fatalf("want busy instead of false miss: %v", e)
	}
	var count int
	if e = s.Pool.QueryRow(ctx, "SELECT count(*) FROM participation_quotas WHERE campaign_id=$1", c.ID).Scan(&count); e != nil {
		t.Fatal(e)
	}
	if count != 0 {
		t.Fatal("busy attempt consumed quota")
	}
	if e = lock.Rollback(ctx); e != nil {
		t.Fatal(e)
	}
	r, e := participate(s, c, "locked-user", "retry")
	if e != nil || r.Status != "won" {
		t.Fatalf("retry lost stock: %+v %v", r, e)
	}
}
func forceDue(t *testing.T, s *Store, c draw.Campaign) {
	t.Helper()
	_, e := s.Pool.Exec(context.Background(), `UPDATE campaigns SET ends_at=clock_timestamp()-interval '2 seconds',draw_at=clock_timestamp()-interval '1 second',
 config=jsonb_set(jsonb_set(config,'{ends_at}',to_jsonb(clock_timestamp()-interval '2 seconds')),'{draw_at}',to_jsonb(clock_timestamp()-interval '1 second')) WHERE id=$1`, c.ID)
	if e != nil {
		t.Fatal(e)
	}
}
func TestScheduledConcurrentWorkersAndClaims(t *testing.T) {
	s := testStore(t)
	c := newCampaign(t, s, draw.Scheduled, 10, 1)
	for i := range 60 {
		r, e := participate(s, c, fmt.Sprint(i), "entry")
		if e != nil || r.Status != "pending" {
			t.Fatalf("entry: %+v %v", r, e)
		}
	}
	if e := (application.Service{Store: s}).Transition(context.Background(), c.ID, "pause", "test"); e != nil {
		t.Fatal(e)
	}
	forceDue(t, s, c)
	var jobs atomic.Int64
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			settled, e := (application.Service{Store: s}).SettleDue(context.Background())
			if e != nil {
				t.Error(e)
			}
			if settled {
				jobs.Add(1)
			}
		})
	}
	wg.Wait()
	if jobs.Load() != 1 {
		t.Fatalf("settled %d times", jobs.Load())
	}
	v, e := (application.Service{Store: s}).GetCampaign(context.Background(), c.ID)
	if e != nil {
		t.Fatal(e)
	}
	if v.State != draw.Completed || v.Winners != 10 || v.Remaining != 0 {
		t.Fatalf("bad settlement: %+v", v)
	}
	page, e := s.Records(context.Background(), application.Filter{CampaignID: c.ID, Status: "won", Limit: 100}, "")
	if e != nil || page.Total != 10 {
		t.Fatalf("records %v %+v", e, page)
	}
	for _, r := range page.Items {
		replay, e := participate(s, c, r.UserID, "entry")
		if e != nil || replay.Status != "won" || replay.ID != r.ID {
			t.Fatalf("settled replay: %+v %v", replay, e)
		}
	}
	id := page.Items[0].ID
	for range 16 {
		wg.Go(func() {
			if e := (application.Service{Store: s}).Claim(context.Background(), id, "operator", new(int64)); e != nil {
				t.Error(e)
			}
		})
	}
	wg.Wait()
	var claims int
	if e = s.Pool.QueryRow(context.Background(), "SELECT count(*) FROM audit_logs WHERE target=$1 AND action='record.complete'", id).Scan(&claims); e != nil {
		t.Fatal(e)
	}
	if claims != 1 {
		t.Fatalf("claim logged %d times", claims)
	}
	stats, e := s.Overview(context.Background())
	if e != nil {
		t.Fatal(e)
	}
	if stats.Entries != 60 || stats.Winners != 10 || stats.Unclaimed != 9 || len(stats.Days) != 7 {
		t.Fatalf("bad overview: %+v", stats)
	}
}
func TestSettlementRollbackAndRecovery(t *testing.T) {
	s := testStore(t)
	c := newCampaign(t, s, draw.Scheduled, 10, 1)
	for i := range 3 {
		if _, e := participate(s, c, fmt.Sprint(i), "entry"); e != nil {
			t.Fatal(e)
		}
	}
	forceDue(t, s, c)
	lock, e := s.Pool.Begin(context.Background())
	if e != nil {
		t.Fatal(e)
	}
	defer rollback(lock)
	if _, e = lock.Exec(context.Background(), "UPDATE records SET user_id=user_id WHERE campaign_id=$1", c.ID); e != nil {
		t.Fatal(e)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	_, e = (application.Service{Store: s}).SettleDue(ctx)
	cancel()
	if e == nil {
		t.Fatal("expected canceled settlement")
	}
	if e = lock.Rollback(context.Background()); e != nil {
		t.Fatal(e)
	}
	pending, e := s.Records(context.Background(), application.Filter{CampaignID: c.ID, Status: "pending", Limit: 10}, "")
	if e != nil || pending.Total != 3 {
		t.Fatalf("partial results escaped rollback: %+v %v", pending, e)
	}
	var backedOff bool
	if e = s.Pool.QueryRow(context.Background(), `SELECT settlement_failures=1 AND settlement_retry_at>clock_timestamp() AND settlement_last_error IS NOT NULL FROM campaigns WHERE id=$1`, c.ID).Scan(&backedOff); e != nil || !backedOff {
		t.Fatalf("canceled settlement did not persist backoff: %v", e)
	}
	// A failed attempt is recoverable after its persisted retry deadline.
	if _, e = s.Pool.Exec(context.Background(), "UPDATE campaigns SET settlement_retry_at=clock_timestamp() WHERE id=$1", c.ID); e != nil {
		t.Fatal(e)
	}
	// Cancellation can close the connection before PostgreSQL has finished
	// releasing its locks. The real worker retries skipped tasks on its next tick.
	deadline := time.Now().Add(3 * time.Second)
	for {
		ok, e := (application.Service{Store: s}).SettleDue(context.Background())
		if e != nil {
			t.Fatalf("recovery: %v", e)
		}
		if ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("canceled settlement was not recoverable")
		}
		time.Sleep(10 * time.Millisecond)
	}
	v, e := (application.Service{Store: s}).GetCampaign(context.Background(), c.ID)
	if e != nil {
		t.Fatal(e)
	}
	if v.Winners != 3 || v.Remaining != 7 {
		t.Fatalf("not enough entrants: %+v", v)
	}
}

func TestSettlementFailureDoesNotStarveLaterCampaigns(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	broken := newCampaign(t, s, draw.Scheduled, 1, 1)
	healthy := newCampaign(t, s, draw.Scheduled, 1, 1)
	for _, c := range []draw.Campaign{broken, healthy} {
		if _, err := participate(s, c, "entrant", "entry"); err != nil {
			t.Fatal(err)
		}
		forceDue(t, s, c)
	}
	// Only the oldest campaign fails, after settlement has started writing results.
	_, err := s.Pool.Exec(ctx, `CREATE FUNCTION fail_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
	BEGIN
	 IF NEW.campaign_id='`+broken.ID+`'::uuid THEN RAISE EXCEPTION 'injected settlement failure'; END IF;
	 RETURN NEW;
	END $$;
	CREATE TRIGGER fail_settlement BEFORE UPDATE ON records FOR EACH ROW EXECUTE FUNCTION fail_settlement()`)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = (application.Service{Store: s}).SettleDue(ctx); err == nil {
		t.Fatal("expected injected failure")
	}
	var failures int
	var retryAt time.Time
	var lastError string
	if err = s.Pool.QueryRow(ctx, `SELECT settlement_failures,settlement_retry_at,settlement_last_error FROM campaigns WHERE id=$1`, broken.ID).Scan(&failures, &retryAt, &lastError); err != nil {
		t.Fatal(err)
	}
	if failures != 1 || !retryAt.After(time.Now()) || lastError == "" {
		t.Fatalf("failure not persisted: count=%d retry=%s error=%q", failures, retryAt, lastError)
	}
	// Use another Store to ensure backoff is shared across replicas/restarts.
	other := &Store{Pool: s.Pool}
	if ok, err := (application.Service{Store: other}).SettleDue(ctx); err != nil || !ok {
		t.Fatalf("failed campaign blocked the next campaign: worked=%v err=%v", ok, err)
	}
	v, err := (application.Service{Store: s}).GetCampaign(ctx, healthy.ID)
	if err != nil || v.State != draw.Completed || v.Winners != 1 {
		t.Fatalf("later campaign was not settled: %+v %v", v, err)
	}
	v, err = (application.Service{Store: s}).GetCampaign(ctx, broken.ID)
	if err != nil || v.State != draw.Active || v.Winners != 0 || v.Remaining != 1 {
		t.Fatalf("failed attempt partially committed: %+v %v", v, err)
	}
	if ok, err := (application.Service{Store: other}).SettleDue(ctx); err != nil || ok {
		t.Fatalf("retried before backoff elapsed: worked=%v err=%v", ok, err)
	}
	if _, err = s.Pool.Exec(ctx, `UPDATE campaigns SET settlement_retry_at=clock_timestamp() WHERE id=$1`, broken.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = (application.Service{Store: other}).SettleDue(ctx); err == nil {
		t.Fatal("expected second injected failure")
	}
	var retryDelay float64
	if err = s.Pool.QueryRow(ctx, `SELECT settlement_failures,extract(epoch FROM settlement_retry_at-clock_timestamp()) FROM campaigns WHERE id=$1`, broken.ID).Scan(&failures, &retryDelay); err != nil {
		t.Fatal(err)
	}
	if failures != 2 || retryDelay < 8 || retryDelay > 11 {
		t.Fatalf("backoff did not increase: failures=%d delay=%f", failures, retryDelay)
	}
	if _, err = s.Pool.Exec(ctx, `UPDATE campaigns SET settlement_failures=6,settlement_retry_at=clock_timestamp() WHERE id=$1`, broken.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = (application.Service{Store: other}).SettleDue(ctx); err == nil {
		t.Fatal("expected capped retry to fail")
	}
	if err = s.Pool.QueryRow(ctx, `SELECT extract(epoch FROM settlement_retry_at-clock_timestamp()) FROM campaigns WHERE id=$1`, broken.ID).Scan(&retryDelay); err != nil || retryDelay < 298 || retryDelay > 301 {
		t.Fatalf("backoff cap: delay=%f err=%v", retryDelay, err)
	}
	if _, err = s.Pool.Exec(ctx, `DROP TRIGGER fail_settlement ON records; UPDATE campaigns SET settlement_retry_at=clock_timestamp()`); err != nil {
		t.Fatal(err)
	}
	if ok, err := (application.Service{Store: other}).SettleDue(ctx); err != nil || !ok {
		t.Fatalf("recovery failed: worked=%v err=%v", ok, err)
	}
	var cleared bool
	if err = s.Pool.QueryRow(ctx, `SELECT settlement_failures,COALESCE(settlement_last_error,''),settlement_retry_at IS NULL FROM campaigns WHERE id=$1`, broken.ID).Scan(&failures, &lastError, &cleared); err != nil {
		t.Fatal(err)
	}
	if failures != 0 || lastError != "" || !cleared {
		t.Fatal("successful settlement did not clear failure metadata")
	}
}
func TestImmutablePublishedRulesAndDraftVisibility(t *testing.T) {
	s := testStore(t)
	c := newCampaign(t, s, draw.Instant, 5, 1)
	c.Prizes[0].Weight = 999
	if _, e := (application.Service{Store: s}).Save(context.Background(), c, "test", true); !errors.Is(e, draw.ErrState) {
		t.Fatal("published rules changed", e)
	}
	list, e := (application.Service{Store: s}).Campaigns(context.Background(), application.Filter{Status: "active", Search: "并发", Limit: 10})
	if e != nil || list.Total != 1 || len(list.Items) != 1 {
		t.Fatalf("list filter: %+v %v", list, e)
	}
	c.ID = ""
	draft, e := (application.Service{Store: s}).Save(context.Background(), c, "test", false)
	if e != nil {
		t.Fatal(e)
	}
	v, e := (application.Service{Store: s}).GetCampaign(context.Background(), draft.ID)
	if e != nil || v.Remaining != 5 {
		t.Fatalf("draft inventory: %+v %v", v, e)
	}
}

func TestCampaignPhasesAndAutomaticExpiry(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	active := newCampaign(t, s, draw.Instant, 2, 2)
	record, err := participate(s, active, "existing-user", "original")
	if err != nil {
		t.Fatal(err)
	}
	upcoming := newCampaign(t, s, draw.Instant, 1, 1)
	paused := newCampaign(t, s, draw.Instant, 1, 1)
	scheduled := newCampaign(t, s, draw.Scheduled, 1, 1)
	if err = (application.Service{Store: s}).Transition(ctx, paused.ID, "pause", "test"); err != nil {
		t.Fatal(err)
	}
	// Move the same authoritative timestamp columns and configuration together.
	for _, id := range []string{active.ID, paused.ID, scheduled.ID} {
		_, err = s.Pool.Exec(ctx, `UPDATE campaigns SET ends_at=clock_timestamp()-interval '1 second',config=jsonb_set(config,'{ends_at}',to_jsonb(clock_timestamp()-interval '1 second')) WHERE id=$1`, id)
		if err != nil {
			t.Fatal(err)
		}
	}
	_, err = s.Pool.Exec(ctx, `UPDATE campaigns SET starts_at=clock_timestamp()+interval '10 minutes',config=jsonb_set(config,'{starts_at}',to_jsonb(clock_timestamp()+interval '10 minutes')) WHERE id=$1`, upcoming.ID)
	if err != nil {
		t.Fatal(err)
	}
	check := func(status string, want int64) {
		t.Helper()
		p, e := (application.Service{Store: s}).Campaigns(ctx, application.Filter{Status: status, Limit: 100})
		if e != nil {
			t.Fatal(e)
		}
		if p.Total != want || int64(len(p.Items)) != want {
			t.Fatalf("filter %s total=%d items=%d want %d", status, p.Total, len(p.Items), want)
		}
		for _, v := range p.Items {
			if v.Phase != status {
				t.Fatalf("phase=%s filter=%s", v.Phase, status)
			}
		}
	}
	check("upcoming", 1)
	check("ongoing", 0)
	check("ended", 2)
	check("awaiting_draw", 1)
	check("paused", 0)
	if err = (application.Service{Store: s}).Transition(ctx, active.ID, "pause", "test"); !errors.Is(err, draw.ErrState) {
		t.Fatalf("expired pause: %v", err)
	}
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				worked, e := (application.Service{Store: s}).SettleDue(ctx)
				if e != nil {
					t.Error(e)
					return
				}
				if !worked {
					return
				}
			}
		}()
	}
	wg.Wait()
	for _, id := range []string{active.ID, paused.ID} {
		v, e := (application.Service{Store: s}).GetCampaign(ctx, id)
		if e != nil {
			t.Fatal(e)
		}
		if v.State != draw.Completed || v.Phase != "ended" {
			t.Fatalf("not expired: %+v", v)
		}
		var audits int
		if e = s.Pool.QueryRow(ctx, `SELECT count(*) FROM audit_logs WHERE target=$1 AND action='campaign.expire'`, id).Scan(&audits); e != nil {
			t.Fatal(e)
		}
		if audits != 1 {
			t.Fatalf("duplicate expiry audit: %d", audits)
		}
	}
	v, err := (application.Service{Store: s}).GetCampaign(ctx, scheduled.ID)
	if err != nil {
		t.Fatal(err)
	}
	if v.State != draw.Active || v.Phase != "awaiting_draw" {
		t.Fatalf("scheduled closed before settlement: %+v", v)
	}
	retry, err := participate(s, active, "existing-user", "original")
	if err != nil || retry.ID != record.ID {
		t.Fatalf("expired replay: %+v %v", retry, err)
	}
	_, err = participate(s, active, "another-user", "new")
	if !errors.Is(err, draw.ErrClosed) {
		t.Fatalf("expired accepted new draw: %v", err)
	}
}
