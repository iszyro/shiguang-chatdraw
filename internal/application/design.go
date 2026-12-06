package application

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"shiguang-chatdraw/internal/domain/draw"
	"shiguang-chatdraw/internal/h5"
)

var ErrDesignUnavailable = errors.New("design_unavailable")
var ErrDesignConnection = errors.New("design_connection_failed")

type DesignMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type DesignRequest struct {
	ContinueDesign bool            `json:"-"`
	TaskID         string          `json:"task_id,omitempty"`
	Provider       string          `json:"provider"`
	Model          string          `json:"model,omitempty"`
	Prompt         string          `json:"prompt"`
	Campaign       draw.Campaign   `json:"campaign"`
	History        []DesignMessage `json:"history,omitempty"`
}

func (r DesignRequest) Validate() error {
	invalid := func(message string) error { return fmt.Errorf("%w: %s", draw.ErrInvalid, message) }
	if r.TaskID != "" && (len(r.TaskID) != 36 || strings.Trim(r.TaskID, "0123456789abcdef-") != "") {
		return invalid("设计任务 ID 不合法")
	}
	if r.Provider != "openai" && r.Provider != "deepseek" {
		return invalid("请选择 OpenAI 或 DeepSeek")
	}
	if len(r.Model) > 200 || strings.ContainsAny(r.Model, "\r\n") {
		return invalid("模型名称不合法")
	}
	if strings.TrimSpace(r.Prompt) == "" || len(r.Prompt) > 8000 {
		return invalid("设计要求不能为空，且不得超过 8000 字节")
	}
	if len(r.Campaign.TemplateHTML) > h5.MaxTemplateBytes {
		return invalid("模板不得超过 256 KiB")
	}
	if err := r.Campaign.Validate(); err != nil {
		return err
	}
	if len(r.History) > 20 {
		return invalid("对话历史最多 20 条")
	}
	for _, message := range r.History {
		if (message.Role != "user" && message.Role != "assistant") || strings.TrimSpace(message.Content) == "" || len(message.Content) > 8000 {
			return invalid("对话历史格式不合法")
		}
	}
	return nil
}

type DesignEvent struct {
	TaskID     string `json:"task_id,omitempty"`
	Type       string `json:"type"`
	Step       string `json:"step,omitempty"`
	Message    string `json:"message,omitempty"`
	HTML       string `json:"html,omitempty"`
	Characters int    `json:"characters,omitempty"`
}

// DesignSteerer adds instructions to a running design task without opening a new task.
type DesignSteerer interface {
	Steer(context.Context, string, string) error
}

type DesignProvider struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Model     string   `json:"model"`
	Available bool     `json:"available"`
	BaseURL   string   `json:"base_url"`
	Models    []string `json:"models"`
	Enabled   bool     `json:"enabled"`
	HasAPIKey bool     `json:"has_api_key"`
}

type Designer interface {
	Providers(context.Context) ([]DesignProvider, error)
	UpdateProvider(context.Context, string, DesignProviderUpdate) error
	TestProvider(context.Context, string, DesignProviderUpdate) (DesignProviderHealth, error)
	Design(context.Context, DesignRequest, func(DesignEvent) error) error
}

type DesignProviderHealth struct {
	OK        bool   `json:"ok"`
	Provider  string `json:"provider"`
	Model     string `json:"model"`
	LatencyMS int64  `json:"latency_ms"`
	Message   string `json:"message"`
}
