package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"dashdash/internal/auth"
	"dashdash/internal/backup"
	"dashdash/internal/cache"
	"dashdash/internal/config"
	"dashdash/internal/crypto"
	"dashdash/internal/db"
	"dashdash/internal/healthcheck"
	httpapi "dashdash/internal/http"
	"dashdash/internal/icons"
	"dashdash/internal/widgets"
	"dashdash/internal/widgets/actions"
	"dashdash/internal/widgets/audiobookshelf"
	"dashdash/internal/widgets/bookmarks"
	"dashdash/internal/widgets/clock"
	"dashdash/internal/widgets/customapi"
	"dashdash/internal/widgets/dns"
	"dashdash/internal/widgets/docker"
	"dashdash/internal/widgets/downloads"
	"dashdash/internal/widgets/ical"
	"dashdash/internal/widgets/iframe"
	"dashdash/internal/widgets/immich"
	"dashdash/internal/widgets/jellyfin"
	"dashdash/internal/widgets/komga"
	"dashdash/internal/widgets/notes"
	"dashdash/internal/widgets/pbs"
	"dashdash/internal/widgets/proxmox"
	"dashdash/internal/widgets/radarr"
	"dashdash/internal/widgets/rss"
	"dashdash/internal/widgets/seerr"
	"dashdash/internal/widgets/sonarr"
	"dashdash/internal/widgets/sysinfo"
	"dashdash/internal/widgets/uptime"
	"dashdash/internal/widgets/weather"
	"dashdash/internal/widgets/wol"
	"dashdash/web"
)

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	cfg := config.Load()

	cipher, err := crypto.New(cfg.MasterKey, cfg.DataDir)
	if err != nil {
		slog.Error("failed to initialize encryption cipher", "error", err)
		os.Exit(1)
	}

	store, err := db.Open(cfg.DBPath)
	if err != nil {
		slog.Error("failed to initialize sqlite database", "error", err)
		os.Exit(1)
	}
	defer func() { _ = store.Close() }()

	iconProxy, err := icons.NewProxy(cfg.IconsDir)
	if err != nil {
		slog.Error("failed to initialize icon proxy", "error", err)
		os.Exit(1)
	}

	memCache := cache.New()
	authMgr := auth.NewManager(store, cipher.KeyBytes())
	authMgr.SetTrustedProxies(cfg.TrustedProxies)
	backupMgr := backup.NewManager(store, cfg.DBPath, cfg.DataDir)
	healthMon := healthcheck.NewMonitor(store)
	healthMon.SetDecryptFunc(cipher.Decrypt)
	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()
	backupMgr.StartScheduler(bgCtx)
	healthMon.Start(bgCtx)

	registry := widgets.NewRegistry()
	registry.Register(clock.New())
	registry.Register(weather.New())
	registry.Register(bookmarks.New(store))
	registry.Register(customapi.New())
	registry.Register(jellyfin.New())
	registry.Register(immich.New())
	registry.Register(komga.New())
	registry.Register(audiobookshelf.New())
	registry.Register(radarr.New())
	registry.Register(sonarr.New())
	registry.Register(seerr.New())
	registry.Register(downloads.New())
	registry.Register(dns.New())
	registry.Register(pbs.New())
	registry.Register(proxmox.New())
	registry.Register(notes.New())
	registry.Register(rss.New())
	registry.Register(sysinfo.New(cfg.DataDir))
	registry.Register(wol.New())
	registry.Register(iframe.New())
	registry.Register(ical.New())
	registry.Register(actions.New())
	registry.Register(uptime.New(store, healthMon))
	registry.Register(docker.New())

	webFS, err := web.DistFS()
	if err != nil {
		slog.Error("failed to load embedded web assets", "error", err)
		os.Exit(1)
	}

	handler := httpapi.NewServer(cfg, store, cipher, authMgr, memCache, iconProxy, backupMgr, healthMon, registry, webFS)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		slog.Info("Dadash server started", "addr", srv.Addr, "data_dir", cfg.DataDir)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("http server error", "error", err)
			os.Exit(1)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	slog.Info("shutting down Dadash...")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
