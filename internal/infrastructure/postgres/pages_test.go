package postgres

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
	"shiguang-chatdraw/internal/infrastructure/staticpages"
)

func TestPublicationWritesImmutableFileAndRollsBackOnDiskFailure(t *testing.T) {
	store := testStore(t)
	ctx := context.Background()
	dir := t.TempDir()
	files := staticpages.New(dir)
	svc := application.Service{Store: store, Pages: files}
	c := newCampaign(t, store, draw.Instant, 10, 2)
	if err := svc.BackfillPages(ctx); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "h5", "campaigns", c.ID+".html")
	before, err := os.ReadFile(path)
	if err != nil || !strings.Contains(string(before), "一等奖") {
		t.Fatal(err)
	}
	for _, action := range []string{"pause", "resume", "close"} {
		if err = svc.Transition(ctx, c.ID, action, "test"); err != nil {
			t.Fatal(err)
		}
		next, e := os.ReadFile(path)
		if e != nil || string(next) != string(before) {
			t.Fatal("state transition changed file", e)
		}
	}
	c.TemplateHTML = "<head></head><body>changed</body>"
	if _, err = svc.Save(ctx, c, "test", true); !errors.Is(err, draw.ErrState) {
		t.Fatal("published source editable", err)
	}
	c.ID = ""
	c.EndsAt = time.Now().Add(time.Hour)
	c.TemplateHTML = "{{"
	c, err = svc.Save(ctx, c, "test", false)
	if err != nil {
		t.Fatal(err)
	}
	if err = svc.Transition(ctx, c.ID, "publish", "test"); !errors.Is(err, draw.ErrInvalid) {
		t.Fatal(err)
	}
	assertDraftWithoutInventory(t, store, c.ID)
	c.TemplateHTML = h5.DefaultTemplate
	c, err = svc.Save(ctx, c, "test", true)
	if err != nil {
		t.Fatal(err)
	}
	blocked := filepath.Join(t.TempDir(), "regular-file")
	if err = os.WriteFile(blocked, []byte("blocked"), 0644); err != nil {
		t.Fatal(err)
	}
	svc.Pages = staticpages.New(blocked)
	if err = svc.Transition(ctx, c.ID, "publish", "test"); err == nil {
		t.Fatal("ignored disk failure")
	}
	assertDraftWithoutInventory(t, store, c.ID)
	svc.Pages = files
	if err = svc.Transition(ctx, c.ID, "publish", "test"); err != nil {
		t.Fatal(err)
	}
	if ok, err := files.Exists(c.ID); err != nil || !ok {
		t.Fatal("publication omitted disk file", err)
	}
}
func assertDraftWithoutInventory(t *testing.T, s *Store, id string) {
	t.Helper()
	var state string
	var count int
	if err := s.Pool.QueryRow(context.Background(), `SELECT state,(SELECT count(*) FROM inventory WHERE campaign_id=$1) FROM campaigns WHERE id=$1`, id).Scan(&state, &count); err != nil {
		t.Fatal(err)
	}
	if state != "draft" || count != 0 {
		t.Fatalf("partial publication: %s stock=%d", state, count)
	}
}
func TestBackfillPagesBackfillsSourceAndPreservesExistingFiles(t *testing.T) {
	store := testStore(t)
	ctx := context.Background()
	dir := t.TempDir()
	files := staticpages.New(dir)
	svc := application.Service{Store: store, Pages: files}
	active := newCampaign(t, store, draw.Instant, 10, 1)
	paused := newCampaign(t, store, draw.Instant, 20, 1)
	closed := newCampaign(t, store, draw.Instant, 30, 1)
	if err := svc.Transition(ctx, paused.ID, "pause", "test"); err != nil {
		t.Fatal(err)
	}
	if err := svc.Transition(ctx, closed.ID, "close", "test"); err != nil {
		t.Fatal(err)
	}
	draft := active
	draft.ID = ""
	draft.TemplateHTML = ""
	draft, err := svc.Save(ctx, draft, "test", false)
	if err != nil {
		t.Fatal(err)
	}
	// Simulate existing activities created before template/file publication existed.
	if _, err = store.Pool.Exec(ctx, `UPDATE campaigns SET config=config-'template_html'`); err != nil {
		t.Fatal(err)
	}
	if _, err = files.Write(ctx, draft.ID, "orphan from interrupted publication"); err != nil {
		t.Fatal(err)
	}
	if err = svc.BackfillPages(ctx); err != nil {
		t.Fatal(err)
	}
	for _, c := range []draw.Campaign{active, paused, closed} {
		html, e := os.ReadFile(filepath.Join(dir, "h5", "campaigns", c.ID+".html"))
		if e != nil || !strings.Contains(string(html), "一等奖") {
			t.Fatal("missing backfill", e)
		}
		view, e := svc.GetCampaign(ctx, c.ID)
		if e != nil || view.TemplateHTML != h5.DefaultTemplate {
			t.Fatal("missing default source", e)
		}
	}
	if ok, e := files.Exists(draft.ID); e != nil || ok {
		t.Fatal("draft exposed a page", e)
	}
	path := filepath.Join(dir, "h5", "campaigns", active.ID+".html")
	before, _ := os.ReadFile(path)
	if err = svc.BackfillPages(ctx); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(path)
	if string(before) != string(after) {
		t.Fatal("backfill rewrote published file")
	}
	// A new replica/empty disk can reconstruct artifacts from the stored template sources.
	if err = files.Remove(active.ID); err != nil {
		t.Fatal(err)
	}
	if err = svc.BackfillPages(ctx); err != nil {
		t.Fatal(err)
	}
	var stock int64
	if err = store.Pool.QueryRow(ctx, `SELECT sum(remaining) FROM inventory`).Scan(&stock); err != nil || stock != 60 {
		t.Fatal("backfill changed stock", err)
	}
}
