package main

import (
	"shiguang-chatdraw/internal/infrastructure/design"
	"shiguang-chatdraw/internal/transport/httpapi"
)

type databaseConfig struct {
	DatabaseURL string `env:"DATABASE_URL" required:"true"`
	DBMaxConns  int32  `env:"DB_MAX_CONNS" default:"32" min:"2" max:"200"`
}

type authConfig struct {
	AppID     string `env:"WECHAT_APP_ID"`
	AppSecret string `env:"WECHAT_APP_SECRET"`
	DevLogin  bool   `env:"AUTH_DEV_LOGIN" default:"false"`
}

type config struct {
	Design      design.Config
	Database    databaseConfig
	AdminAPIKey string `env:"ADMIN_API_KEY" required:"true" minLength:"24"`
	Auth        authConfig
	WebDir      string `env:"WEB_DIR" default:"web/dist"`
	HTTPAddr    string `env:"HTTP_ADDR" default:":28080"`
}

func loadDatabaseConfig() (databaseConfig, error) {
	var cfg databaseConfig
	err := loadEnvironment(&cfg)
	return cfg, err
}

func loadConfig() (config, error) {
	var cfg config
	if err := loadEnvironment(&cfg); err != nil {
		return cfg, err
	}
	return cfg, httpapi.AuthConfig(cfg.Auth).Validate()
}
