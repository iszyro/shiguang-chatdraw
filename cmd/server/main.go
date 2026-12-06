package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/infrastructure/design"
	"shiguang-chatdraw/internal/infrastructure/postgres"
	"shiguang-chatdraw/internal/infrastructure/staticpages"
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
	backfillH5 := flag.Bool("backfill-h5", false, "generate missing published H5 files once and exit")
	flag.Parse()
	var cfg config
	var err error
	if *migrateOnly {
		cfg.Database, err = loadDatabaseConfig()
	} else {
		cfg, err = loadConfig()
	}
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	startup, cancel := context.WithTimeout(ctx, 30*time.Second)
	store, err := postgres.Open(startup, cfg.Database.DatabaseURL, cfg.Database.DBMaxConns)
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
	authConfig := httpapi.AuthConfig(cfg.Auth)
	auth, err := httpapi.NewAuth(store, wechat.NewClient(authConfig.AppID, authConfig.AppSecret), authConfig)
	if err != nil {
		return err
	}
	service := application.Service{Store: store, Pages: staticpages.New(cfg.WebDir)}
	if *backfillH5 {
		return service.BackfillPages(ctx)
	}
	designer, err := design.NewWithStore(ctx, cfg.Design, store)
	if err != nil {
		return err
	}
	api := httpapi.NewWithDesigner(service, cfg.AdminAPIKey, auth, designer)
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
	mux.Handle("/", webui.New(cfg.WebDir))
	server := &http.Server{Addr: cfg.HTTPAddr, Handler: mux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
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
	slog.Info("shiguang-chatdraw server listening", "address", cfg.HTTPAddr)
	err = server.ListenAndServe()
	stop()
	<-workerDone
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
