package application

import (
	"context"
	"fmt"
	"net/url"
	"strings"

	"shiguang-chatdraw/internal/domain/draw"
)

// DesignProviderConfig is server-only; API responses use DesignProvider.
type DesignProviderConfig struct {
	ID           string
	BaseURL      string
	Models       []string
	DefaultModel string
	APIKey       string `json:"-"`
	Enabled      bool
}

type DesignProviderUpdate struct {
	BaseURL      string   `json:"base_url"`
	Models       []string `json:"models"`
	DefaultModel string   `json:"default_model"`
	APIKey       string   `json:"api_key,omitempty"`
	ClearAPIKey  bool     `json:"clear_api_key,omitempty"`
	Enabled      bool     `json:"enabled"`
}

func (u DesignProviderUpdate) Validate() error {
	invalid := func(s string) error { return fmt.Errorf("%w: %s", draw.ErrInvalid, s) }
	parsed, err := url.Parse(u.BaseURL)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" || len(u.BaseURL) > 2048 || strings.ContainsAny(u.BaseURL, " \t\r\n") {
		return invalid("接口地址须为有效的 HTTP/HTTPS Base URL，不含凭据、查询参数或片段")
	}
	if len(u.Models) < 1 || len(u.Models) > 30 {
		return invalid("请配置 1 到 30 个模型")
	}
	found := false
	seen := map[string]bool{}
	for _, name := range u.Models {
		if strings.TrimSpace(name) != name || name == "" || len(name) > 200 || strings.ContainsAny(name, "\r\n") || seen[name] {
			return invalid("模型名称不能为空、重复或超过 200 字节")
		}
		seen[name] = true
		if name == u.DefaultModel {
			found = true
		}
	}
	if !found {
		return invalid("默认模型必须在模型列表中")
	}
	if len(u.APIKey) > 4096 || strings.ContainsAny(u.APIKey, "\r\n") || (u.ClearAPIKey && u.APIKey != "") {
		return invalid("API Key 格式不合法")
	}
	return nil
}

type DesignProviderStore interface {
	DesignProviderConfigs(context.Context) ([]DesignProviderConfig, error)
	SaveDesignProvider(context.Context, DesignProviderConfig, bool) error
}
