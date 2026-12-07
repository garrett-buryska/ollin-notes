package config

import (
	"fmt"
	"os"
	"strings"
)

// Config holds runtime configuration for the ollin-notes App.
type Config struct {
	Addr          string
	DatabaseURL   string
	OllinCoreURL  string
	OllinAppToken string
	DataDir       string
}

// Load reads configuration from environment variables.
func Load() (Config, error) {
	addr := strings.TrimSpace(os.Getenv("ADDR"))
	if addr == "" {
		addr = ":8080"
	}

	dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if dbURL == "" {
		return Config{}, fmt.Errorf("DATABASE_URL is required")
	}

	dataDir := strings.TrimSpace(os.Getenv("OLLIN_NOTES_DATA_DIR"))
	if dataDir == "" {
		dataDir = "./data"
	}

	return Config{
		Addr:          addr,
		DatabaseURL:   dbURL,
		OllinCoreURL:  strings.TrimRight(strings.TrimSpace(os.Getenv("OLLIN_CORE_URL")), "/"),
		OllinAppToken: strings.TrimSpace(os.Getenv("OLLIN_APP_TOKEN")),
		DataDir:       dataDir,
	}, nil
}
