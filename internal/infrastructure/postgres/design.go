package postgres

import (
	"context"
	"encoding/json"

	"shiguang-chatdraw/internal/application"
)

func (s *Store) DesignProviderConfigs(ctx context.Context) ([]application.DesignProviderConfig, error) {
	rows, err := s.Pool.Query(ctx, "SELECT id,base_url,models,default_model,api_key,enabled FROM design_providers ORDER BY id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	configs := []application.DesignProviderConfig{}
	for rows.Next() {
		var c application.DesignProviderConfig
		var raw []byte
		if err := rows.Scan(&c.ID, &c.BaseURL, &raw, &c.DefaultModel, &c.APIKey, &c.Enabled); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(raw, &c.Models); err != nil {
			return nil, err
		}
		configs = append(configs, c)
	}
	return configs, rows.Err()
}

func (s *Store) SaveDesignProvider(ctx context.Context, c application.DesignProviderConfig, replaceKey bool) error {
	raw, err := json.Marshal(c.Models)
	if err != nil {
		return err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	_, err = tx.Exec(ctx, `INSERT INTO design_providers(id,base_url,models,default_model,api_key,enabled) VALUES($1,$2,$3,$4,$5,$6)
 ON CONFLICT(id) DO UPDATE SET base_url=EXCLUDED.base_url,models=EXCLUDED.models,default_model=EXCLUDED.default_model,api_key=CASE WHEN $7 THEN EXCLUDED.api_key ELSE design_providers.api_key END,enabled=EXCLUDED.enabled,updated_at=now()`, c.ID, c.BaseURL, raw, c.DefaultModel, c.APIKey, c.Enabled, replaceKey)
	if err != nil {
		return err
	}
	if err := audit(ctx, tx, "admin", "design_provider.update", c.ID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
