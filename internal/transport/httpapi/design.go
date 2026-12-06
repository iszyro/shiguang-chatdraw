package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"syscall"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
)

func (a *API) steerDesign(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Prompt string `json:"prompt"`
	}
	if err := decode(w, r, &input); err != nil {
		return err
	}
	steerer, ok := a.designer.(application.DesignSteerer)
	if !ok {
		writeError(w, 503, "steering_unavailable", "当前设计服务不支持补充想法")
		return nil
	}
	if err := steerer.Steer(r.Context(), r.PathValue("id"), input.Prompt); err != nil {
		if errors.Is(err, draw.ErrNotFound) || errors.Is(err, draw.ErrState) {
			writeError(w, 409, "design_finished", "本轮任务已结束，请发送消息开始下一轮")
			return nil
		}
		return err
	}
	respond(w, http.StatusAccepted, map[string]bool{"accepted": true})
	return nil
}

func (a *API) designProviders(w http.ResponseWriter, r *http.Request) error {
	providers := []application.DesignProvider{}
	if a.designer != nil {
		var err error
		providers, err = a.designer.Providers(r.Context())
		if err != nil {
			return err
		}
	}
	respond(w, 200, map[string]any{"providers": providers})
	return nil
}

func (a *API) designTemplate(w http.ResponseWriter, r *http.Request) error {
	var input application.DesignRequest
	if err := decode(w, r, &input); err != nil {
		return err
	}
	if err := input.Validate(); err != nil {
		return err
	}
	available := false
	if a.designer != nil {
		providers, err := a.designer.Providers(r.Context())
		if err != nil {
			return err
		}
		for _, provider := range providers {
			if provider.ID == input.Provider && provider.Available {
				available = true
				if input.Model != "" {
					allowed := false
					for _, model := range provider.Models {
						if model == input.Model {
							allowed = true
						}
					}
					if !allowed {
						writeError(w, 400, "invalid_input", "模型不在所选供应商的配置列表中")
						return nil
					}
				}
			}
		}
	}
	if !available {
		writeError(w, http.StatusServiceUnavailable, "design_unavailable", "所选模型尚未配置，请在供应商设置中配置 API Key 并启用供应商")
		return nil
	}
	controller := http.NewResponseController(w)
	// Design has its own timeout; extend the server's normal short write deadline.
	if err := controller.SetWriteDeadline(time.Now().Add(3*time.Minute + 15*time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		return err
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("X-Accel-Buffering", "no")
	if err := controller.Flush(); err != nil {
		return nil
	}
	send := func(event application.DesignEvent) error {
		data, err := json.Marshal(event)
		if err != nil {
			return err
		}
		if _, err = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event.Type, data); err != nil {
			return err
		}
		return controller.Flush()
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	events := make(chan application.DesignEvent)
	done := make(chan error, 1)
	go func() {
		done <- a.designer.Design(ctx, input, func(event application.DesignEvent) error {
			select {
			case events <- event:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	}()
	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case event := <-events:
			if err := send(event); err != nil {
				return nil
			}
		case err := <-done:
			if err != nil && !errors.Is(err, context.Canceled) {
				slog.Warn("template design failed", "provider", input.Provider, "error", err)
				message := "模板生成失败或未通过校验，请调整要求后重试"
				if errors.Is(err, context.DeadlineExceeded) {
					message = "模板生成超时，请重试或缩短设计要求"
				}
				_ = send(application.DesignEvent{Type: "error", Message: message})
			}
			return nil
		case <-heartbeat.C:
			if _, err := fmt.Fprint(w, ": heartbeat\n\n"); err != nil {
				return nil
			}
			if err := controller.Flush(); err != nil {
				return nil
			}
		case <-ctx.Done():
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				_ = send(application.DesignEvent{Type: "error", Message: "模板生成超时，请重试"})
			}
			return nil
		}
	}
}

func (a *API) updateDesignProvider(w http.ResponseWriter, r *http.Request) error {
	var input application.DesignProviderUpdate
	if err := decode(w, r, &input); err != nil {
		return err
	}
	if a.designer == nil {
		writeError(w, 503, "design_unavailable", "供应商配置暂不可用")
		return nil
	}
	if err := a.designer.UpdateProvider(r.Context(), r.PathValue("provider"), input); err != nil {
		if errors.Is(err, application.ErrDesignUnavailable) {
			writeError(w, 503, "design_unavailable", "供应商配置存储暂不可用")
			return nil
		}
		return err
	}
	return a.designProviders(w, r)
}

func (a *API) testDesignProvider(w http.ResponseWriter, r *http.Request) error {
	var input application.DesignProviderUpdate
	if err := decode(w, r, &input); err != nil {
		return err
	}
	if a.designer == nil {
		writeError(w, 503, "design_unavailable", "供应商测试暂不可用")
		return nil
	}
	health, err := a.designer.TestProvider(r.Context(), r.PathValue("provider"), input)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return nil
		}
		if errors.Is(err, context.DeadlineExceeded) {
			writeError(w, 504, "design_connection_timeout", "连接测试超时，请检查接口地址或稍后重试")
			return nil
		}
		if errors.Is(err, syscall.ECONNREFUSED) {
			writeError(w, 502, "design_connection_refused", "无法连接模型服务：目标端口拒绝连接。请确认服务已启动、接口端口正确；localhost 指向后端所在机器。")
			return nil
		}
		if errors.Is(err, application.ErrDesignConnection) {
			writeError(w, 502, "design_connection_failed", "连接测试失败，请检查接口地址、API Key 和默认模型")
			return nil
		}
		return err
	}
	respond(w, 200, health)
	return nil
}
