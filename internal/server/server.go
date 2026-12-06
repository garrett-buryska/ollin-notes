package server

import (
	"encoding/json"
	"io/fs"
	"net/http"
	"strings"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/core"
	"github.com/garrett-buryska/ollin-notes/internal/notes"
	"github.com/garrett-buryska/ollin-notes/web"
	"github.com/jackc/pgx/v5/pgxpool"
)

// New builds the HTTP handler for ollin-notes.
func New(pool *pgxpool.Pool, coreClient *core.Client) http.Handler {
	mux := http.NewServeMux()
	notesHandler := notes.NewHandler(pool, coreClient)

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if pool != nil {
			if err := pool.Ping(r.Context()); err != nil {
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unhealthy"})
				return
			}
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	mux.HandleFunc("GET /api/me", func(w http.ResponseWriter, r *http.Request) {
		member, ok := auth.RequireAuthenticated(w, r)
		if !ok {
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"member": member})
	})

	mux.HandleFunc("GET /api/members", func(w http.ResponseWriter, r *http.Request) {
		member, ok := auth.RequireAuthenticated(w, r)
		if !ok {
			return
		}
		members, err := coreClient.ListMembers(r.Context())
		if err != nil {
			// Fallback to the authenticated caller so UI remains functional if Core is unreachable.
			members = []core.Member{{
				ID:       member.ID,
				Username: member.Username,
				Role:     string(member.Role),
			}}
		}
		writeJSON(w, http.StatusOK, map[string]any{"members": members})
	})

	// Notes API
	mux.HandleFunc("GET /api/notes", notesHandler.List)
	mux.HandleFunc("POST /api/notes", notesHandler.Create)
	mux.HandleFunc("GET /api/notes/{id}", notesHandler.Get)
	mux.HandleFunc("PUT /api/notes/{id}", notesHandler.Update)
	mux.HandleFunc("PATCH /api/notes/{id}/visibility", notesHandler.ChangeVisibility)
	mux.HandleFunc("DELETE /api/notes/{id}", notesHandler.Delete)

	// Embedded SPA static files.
	distFS, err := fs.Sub(web.DistFS, "dist")
	if err == nil {
		fileServer := http.FileServer(http.FS(distFS))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
				return
			}
			cleanPath := strings.TrimPrefix(r.URL.Path, "/")
			if cleanPath == "" {
				cleanPath = "index.html"
			}
			if _, statErr := fs.Stat(distFS, cleanPath); statErr != nil {
				r2 := r.Clone(r.Context())
				r2.URL.Path = "/"
				fileServer.ServeHTTP(w, r2)
				return
			}
			fileServer.ServeHTTP(w, r)
		})
	}

	return mux
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
