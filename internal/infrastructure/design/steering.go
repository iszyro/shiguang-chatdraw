package design

import (
	"context"
	"fmt"
	"strings"
	"sync"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
)

type designSession struct {
	mu      sync.Mutex
	pending []string
	count   int
	closed  bool
	wake    chan struct{}
}

func (d *Designer) Steer(ctx context.Context, id, prompt string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	prompt = strings.TrimSpace(prompt)
	if prompt == "" || len(prompt) > 8000 {
		return fmt.Errorf("%w: 补充想法不能为空，且不得超过 8000 字节", draw.ErrInvalid)
	}
	value, ok := d.sessions.Load(id)
	if !ok {
		return draw.ErrNotFound
	}
	s := value.(*designSession)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return draw.ErrState
	}
	if s.count >= 20 {
		return fmt.Errorf("%w: 本轮补充消息已达 20 条，请等待任务完成", draw.ErrInvalid)
	}
	s.pending = append(s.pending, prompt)
	s.count++
	select {
	case s.wake <- struct{}{}:
	default:
	}
	return nil
}

// A task owns one SSE connection and one terminal result. Supplemental messages
// checkpoint the current model call, then continue the same task with all requirements.
// Provider APIs cannot change a completion's input after it has been submitted.
func (d *Designer) Design(ctx context.Context, req application.DesignRequest, emit func(application.DesignEvent) error) error {
	if err := req.Validate(); err != nil {
		return err
	}
	if req.TaskID == "" {
		return d.designOnce(ctx, req, emit)
	}
	s := &designSession{wake: make(chan struct{}, 1)}
	if _, loaded := d.sessions.LoadOrStore(req.TaskID, s); loaded {
		return draw.ErrState
	}
	defer func() {
		s.mu.Lock()
		s.closed = true
		s.mu.Unlock()
		d.sessions.Delete(req.TaskID)
	}()
	ctx, cancelTask := context.WithTimeout(ctx, Timeout)
	defer cancelTask()
	if err := emit(application.DesignEvent{Type: "ready", TaskID: req.TaskID}); err != nil {
		return err
	}
	original := req.Prompt
	for {
		callCtx, cancelCall := context.WithCancel(ctx)
		type outcome struct {
			event      application.DesignEvent
			err        error
			generating bool
		}
		done := make(chan outcome, 1)
		go func(input application.DesignRequest) {
			var terminal application.DesignEvent
			generating := input.ContinueDesign
			err := d.designOnce(callCtx, input, func(event application.DesignEvent) error {
				if event.Type == "tip" && event.Step == "activity_type" {
					generating = true
				}
				if event.Type == "result" || event.Type == "reply" {
					terminal = event
					return nil
				}
				return emit(event)
			})
			done <- outcome{event: terminal, err: err, generating: generating}
		}(req)
		var result outcome
		finished := false
		select {
		case result = <-done:
			finished = true
		case <-s.wake:
		case <-ctx.Done():
			cancelCall()
			<-done
			return ctx.Err()
		}
		// Steer and terminal delivery are serialized: every accepted message is
		// consumed before the single final result can be emitted.
		s.mu.Lock()
		pending := s.pending
		s.pending = nil
		select {
		case <-s.wake:
		default:
		}
		if len(pending) == 0 && finished {
			s.closed = true
		}
		s.mu.Unlock()
		if len(pending) == 0 && finished {
			cancelCall()
			if result.err != nil {
				return result.err
			}
			return emit(result.event)
		}
		if len(pending) == 0 {
			// A stale wake may remain after draining messages at completion.
			cancelCall()
			if !finished {
				<-done
			}
			continue
		}
		cancelCall()
		if !finished {
			result = <-done
		}
		req.ContinueDesign = result.generating
		req.History = append(req.History, application.DesignMessage{Role: "user", Content: req.Prompt})
		for _, text := range pending[:len(pending)-1] {
			req.History = append(req.History, application.DesignMessage{Role: "user", Content: text})
		}
		if len(req.History) > 20 {
			req.History = append([]application.DesignMessage{{Role: "user", Content: original}}, req.History[len(req.History)-19:]...)
		}
		req.Prompt = pending[len(pending)-1]
		if err := emit(application.DesignEvent{Type: "tip", Step: "steer", Message: "已收到补充想法，正在调整当前设计"}); err != nil {
			return err
		}
	}
}
