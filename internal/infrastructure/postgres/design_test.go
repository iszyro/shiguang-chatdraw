package postgres

import (
	"context"
	"testing"

	"shiguang-chatdraw/internal/application"
)

func TestDesignProviderPersistenceAndAudit(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	c := application.DesignProviderConfig{ID: "openai", BaseURL: "https://example.com/v1", Models: []string{"model-a", "model-b"}, DefaultModel: "model-b", APIKey: "test-secret", Enabled: true}
	if err := s.SaveDesignProvider(ctx, c, true); err != nil {
		t.Fatal(err)
	}
	configs, err := s.DesignProviderConfigs(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(configs) != 1 || configs[0].APIKey != c.APIKey || configs[0].DefaultModel != "model-b" || len(configs[0].Models) != 2 {
		t.Fatalf("unexpected configs: count %d", len(configs))
	}
	c.APIKey = "stale-secret"
	c.Enabled = false
	if err := s.SaveDesignProvider(ctx, c, false); err != nil {
		t.Fatal(err)
	}
	configs, err = s.DesignProviderConfigs(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if configs[0].APIKey != "test-secret" || configs[0].Enabled {
		t.Fatal("key not retained or enable state not saved")
	}
	c.APIKey = ""
	if err := s.SaveDesignProvider(ctx, c, true); err != nil {
		t.Fatal(err)
	}
	configs, err = s.DesignProviderConfigs(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if configs[0].APIKey != "" {
		t.Fatal("key not cleared")
	}
	var audits int
	if err := s.Pool.QueryRow(ctx, "SELECT count(*) FROM audit_logs WHERE action='design_provider.update' AND target='openai'").Scan(&audits); err != nil {
		t.Fatal(err)
	}
	if audits != 3 {
		t.Fatalf("audits = %d", audits)
	}
}
