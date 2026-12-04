package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/infrastructure/postgres"
	"shiguang-chatdraw/internal/infrastructure/wechat"
	"shiguang-chatdraw/internal/transport/httpapi"
	"shiguang-chatdraw/internal/transport/webui"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server failed", "error", err)
		os.Exit(1)
	}
}
func run() error {
	migrate := flag.Bool("migrate", false, "apply migrations before serving")
	migrateOnly := flag.Bool("migrate-only", false, "apply migrations and exit")
	flag.Parse()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		return errors.New("DATABASE_URL is required")
	}
	maxConns := int32(32)
	if raw := os.Getenv("DB_MAX_CONNS"); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 2 || n > 200 {
			return errors.New("DB_MAX_CONNS must be 2..200")
		}
		maxConns = int32(n)
	}
	startup, cancel := context.WithTimeout(ctx, 30*time.Second)
	store, err := postgres.Open(startup, url, maxConns)
	cancel()
	if err != nil {
		return err
	}
	defer store.Pool.Close()
	if *migrate || *migrateOnly {
		if err = store.Migrate(ctx); err != nil {
			return err
		}
	}
	if *migrateOnly {
		return nil
	}
	key := os.Getenv("ADMIN_API_KEY")
	if len(key) < 24 {
		return errors.New("ADMIN_API_KEY must contain at least 24 bytes")
	}
	authConfig, err := httpapi.ConfigFromEnvironment(os.Getenv)
	if err != nil {
		return err
	}
	auth, err := httpapi.NewAuth(store, wechat.NewClient(authConfig.AppID, authConfig.AppSecret), authConfig)
	if err != nil {
		return err
	}
	service := application.Service{Store: store}
	api := httpapi.NewWithAuth(service, key, auth)
	mux := http.NewServeMux()
	mux.Handle("/api/", api)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status":"ok"}`))
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		c, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()
		if e := store.Pool.Ping(c); e != nil {
			http.Error(w, "database unavailable", 503)
			return
		}
		w.Write([]byte("ok"))
	})
	webDir := os.Getenv("WEB_DIR")
	if webDir == "" {
		webDir = "web/dist"
	}
	mux.Handle("/", webui.New(webDir))
	addr := os.Getenv("HTTP_ADDR")
	if addr == "" {
		addr = ":28080"
	}
	server := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	workerDone := make(chan struct{})
	go func() {
		defer close(workerDone)
		tick := time.NewTicker(time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				for ctx.Err() == nil {
					job, cancel := context.WithTimeout(ctx, 10*time.Minute)
					settled, e := service.SettleDue(job)
					cancel()
					if e != nil {
						if ctx.Err() == nil {
							slog.Error("scheduled settlement failed", "error", e)
						}
						break
					}
					if !settled {
						break
					}
				}
			}
		}
	}()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	slog.Info("shiguang-chatdraw server listening", "address", addr)
	err = server.ListenAndServe()
	stop()
	<-workerDone
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
