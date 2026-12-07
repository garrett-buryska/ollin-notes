package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/config"
	"github.com/garrett-buryska/ollin-notes/internal/core"
	"github.com/garrett-buryska/ollin-notes/internal/db"
	"github.com/garrett-buryska/ollin-notes/internal/notes"
	"github.com/garrett-buryska/ollin-notes/internal/server"
	"github.com/joho/godotenv"
)

func main() {
	_ = godotenv.Load()

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("config error: %v", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("database open error: %v", err)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		log.Fatalf("database migration error: %v", err)
	}

	coreClient := core.NewClient(cfg.OllinCoreURL, cfg.OllinAppToken)

	go func() {
		if err := notes.PurgeExpiredTrash(ctx, pool); err != nil {
			log.Printf("ollin-notes: initial trash cleanup error: %v", err)
		}
		ticker := time.NewTicker(1 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := notes.PurgeExpiredTrash(ctx, pool); err != nil {
					log.Printf("ollin-notes: periodic trash cleanup error: %v", err)
				}
			}
		}
	}()

	httpServer := &http.Server{
		Addr:              cfg.Addr,
		Handler:           server.New(pool, coreClient, cfg.DataDir),
		ReadHeaderTimeout: 10 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		log.Printf("ollin-notes listening on %s", cfg.Addr)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		if err != nil {
			log.Printf("server error: %v", err)
		}
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownCtx); err != nil {
			log.Printf("graceful shutdown error: %v", err)
		}
	}
}
