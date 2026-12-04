package main

import (
	"strings"
	"testing"
)

func TestLoadConfig(t *testing.T) {
	for _, tc := range []struct {
		name      string
		env       map[string]string
		wantError string
	}{
		{name: "defaults"},
		{name: "overrides", env: map[string]string{"DB_MAX_CONNS": "200", "HTTP_ADDR": ":8080", "WEB_DIR": "static", "AUTH_DEV_LOGIN": "TRUE", "WECHAT_APP_ID": "app", "WECHAT_APP_SECRET": "secret"}},
		{name: "database required", env: map[string]string{"DATABASE_URL": ""}, wantError: "DATABASE_URL"},
		{name: "invalid database pool", env: map[string]string{"DB_MAX_CONNS": "201"}, wantError: "DB_MAX_CONNS"},
		{name: "admin required", env: map[string]string{"ADMIN_API_KEY": ""}, wantError: "ADMIN_API_KEY"},
		{name: "short admin key", env: map[string]string{"ADMIN_API_KEY": "short"}, wantError: "ADMIN_API_KEY"},
		{name: "invalid boolean", env: map[string]string{"AUTH_DEV_LOGIN": "yes"}, wantError: "AUTH_DEV_LOGIN"},
		{name: "incomplete credentials", env: map[string]string{"WECHAT_APP_ID": "app"}, wantError: "configured together"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env := map[string]string{
				"DATABASE_URL":      "postgres://localhost/test",
				"DB_MAX_CONNS":      "",
				"ADMIN_API_KEY":     strings.Repeat("k", 24),
				"WEB_DIR":           "",
				"HTTP_ADDR":         "",
				"WECHAT_APP_ID":     "",
				"WECHAT_APP_SECRET": "",
				"AUTH_DEV_LOGIN":    "",
			}
			for key, value := range tc.env {
				env[key] = value
			}
			for key, value := range env {
				t.Setenv(key, value)
			}
			cfg, err := loadConfig()
			if tc.wantError != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantError) {
					t.Fatalf("expected %q, got %v", tc.wantError, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if cfg.Database.DatabaseURL != env["DATABASE_URL"] {
				t.Fatal("database URL not loaded")
			}
			if tc.name == "defaults" && cfg.Database.DBMaxConns != 32 {
				t.Fatal("database default not applied")
			}
			if tc.name == "overrides" && cfg.Database.DBMaxConns != 200 {
				t.Fatal("database override not applied")
			}
			if tc.name == "defaults" && (cfg.HTTPAddr != ":28080" || cfg.WebDir != "web/dist" || cfg.Auth.DevLogin) {
				t.Fatal("defaults not applied")
			}
			if tc.name == "overrides" && (cfg.HTTPAddr != ":8080" || cfg.WebDir != "static" || !cfg.Auth.DevLogin || cfg.Auth.AppID != "app" || cfg.Auth.AppSecret != "secret") {
				t.Fatal("overrides not applied")
			}
		})
	}
}

func TestLoadDatabaseConfig(t *testing.T) {
	for _, tc := range []struct {
		name      string
		url       string
		pool      string
		wantPool  int32
		wantError string
	}{
		{name: "defaults", url: "postgres://localhost/test", wantPool: 32},
		{name: "minimum pool", url: "postgres://localhost/test", pool: "2", wantPool: 2},
		{name: "maximum pool", url: "postgres://localhost/test", pool: "200", wantPool: 200},
		{name: "database required", wantError: "DATABASE_URL"},
		{name: "small pool", url: "postgres://localhost/test", pool: "1", wantError: "DB_MAX_CONNS"},
		{name: "large pool", url: "postgres://localhost/test", pool: "201", wantError: "DB_MAX_CONNS"},
		{name: "malformed pool", url: "postgres://localhost/test", pool: "many", wantError: "DB_MAX_CONNS"},
		{name: "overflow pool", url: "postgres://localhost/test", pool: "2147483648", wantError: "DB_MAX_CONNS"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("DATABASE_URL", tc.url)
			t.Setenv("DB_MAX_CONNS", tc.pool)
			// Database configuration is independent of HTTP authentication settings.
			t.Setenv("ADMIN_API_KEY", "")
			t.Setenv("WECHAT_APP_ID", "app")
			t.Setenv("WECHAT_APP_SECRET", "")
			t.Setenv("AUTH_DEV_LOGIN", "invalid")
			cfg, err := loadDatabaseConfig()
			if tc.wantError != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantError) {
					t.Fatalf("expected %q, got %v", tc.wantError, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if cfg.DatabaseURL != tc.url || cfg.DBMaxConns != tc.wantPool {
				t.Fatal("database settings not loaded")
			}
		})
	}
}
