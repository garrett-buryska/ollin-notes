package server

import (
	"io/fs"
	"log"
	"net/http"
	"strings"

	"github.com/garrett-buryska/ollin-notes/internal/appearance"
	"github.com/garrett-buryska/ollin-notes/internal/attachments"
	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/core"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/garrett-buryska/ollin-notes/internal/notes"
	"github.com/garrett-buryska/ollin-notes/internal/portability"
	"github.com/garrett-buryska/ollin-notes/web"
	"github.com/jackc/pgx/v5/pgxpool"
)

// New builds the HTTP handler for ollin-notes.
func New(pool *pgxpool.Pool, coreClient *core.Client, dataDir string) http.Handler {
	mux := http.NewServeMux()
	notesHandler := notes.NewHandler(pool, coreClient)
	appearanceHandler := appearance.NewHandler(pool)
	attachmentsHandler := attachments.NewHandler(pool, dataDir)
	portabilityHandler := portability.NewHandler(pool, notesHandler, dataDir)

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if pool != nil {
			if err := pool.Ping(r.Context()); err != nil {
				httpx.WriteJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unhealthy"})
				return
			}
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	mux.HandleFunc("GET /api/me", func(w http.ResponseWriter, r *http.Request) {
		member, ok := auth.RequireAuthenticated(w, r)
		if !ok {
			return
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"member": member})
	})

	mux.HandleFunc("GET /api/members", func(w http.ResponseWriter, r *http.Request) {
		member, ok := auth.RequireAuthenticated(w, r)
		if !ok {
			return
		}
		members, err := coreClient.ListMembers(r.Context())
		if err != nil {
			log.Printf("ollin-notes: failed to fetch household members from core: %v", err)
			// Fallback to the authenticated caller so UI remains functional if Core is unreachable.
			members = []core.Member{{
				ID:       member.ID,
				Username: member.Username,
				Role:     string(member.Role),
			}}
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"members": members})
	})

	// Notes API
	mux.HandleFunc("GET /api/notes", notesHandler.List)
	mux.HandleFunc("GET /api/notes/search", notesHandler.List)
	mux.HandleFunc("POST /api/notes/daily", notesHandler.OpenDailyNote)
	mux.HandleFunc("POST /api/notes", notesHandler.Create)
	mux.HandleFunc("GET /api/notes/{id}", notesHandler.Get)
	mux.HandleFunc("GET /api/notes/{id}/versions", notesHandler.ListVersions)
	mux.HandleFunc("POST /api/notes/{id}/versions/{versionId}/restore", notesHandler.RestoreVersion)
	mux.HandleFunc("GET /api/notes/{id}/backlinks", notesHandler.Backlinks)
	mux.HandleFunc("PUT /api/notes/{id}", notesHandler.Update)
	mux.HandleFunc("PATCH /api/notes/{id}", notesHandler.Update)
	mux.HandleFunc("PATCH /api/notes/{id}/visibility", notesHandler.ChangeVisibility)
	mux.HandleFunc("DELETE /api/notes/{id}", notesHandler.Delete)
	// Templates & Graph API
	mux.HandleFunc("POST /api/templates/{id}/instantiate", notesHandler.InstantiateTemplate)
	mux.HandleFunc("GET /api/graph", notesHandler.Graph)

	// Databases API
	mux.HandleFunc("GET /api/databases/{id}", notesHandler.GetDatabase)
	mux.HandleFunc("POST /api/databases/{id}/query", notesHandler.QueryDatabase)
	mux.HandleFunc("POST /api/databases/{id}/properties", notesHandler.CreateDatabaseProperty)
	mux.HandleFunc("PATCH /api/databases/{id}/properties/{propId}", notesHandler.UpdateDatabaseProperty)
	mux.HandleFunc("PUT /api/databases/{id}/properties/{propId}", notesHandler.UpdateDatabaseProperty)
	mux.HandleFunc("DELETE /api/databases/{id}/properties/{propId}", notesHandler.DeleteDatabaseProperty)
	mux.HandleFunc("POST /api/databases/{id}/views", notesHandler.CreateDatabaseView)
	mux.HandleFunc("PATCH /api/databases/{id}/views/{viewId}", notesHandler.UpdateDatabaseView)
	mux.HandleFunc("PUT /api/databases/{id}/views/{viewId}", notesHandler.UpdateDatabaseView)
	mux.HandleFunc("DELETE /api/databases/{id}/views/{viewId}", notesHandler.DeleteDatabaseView)
	mux.HandleFunc("POST /api/databases/{id}/rows", notesHandler.CreateDatabaseRow)
	mux.HandleFunc("PATCH /api/databases/{id}/rows/{rowId}/properties", notesHandler.UpdateDatabaseRowProperties)
	mux.HandleFunc("PUT /api/databases/{id}/rows/{rowId}/properties", notesHandler.UpdateDatabaseRowProperties)
	mux.HandleFunc("DELETE /api/databases/{id}/rows/{rowId}", notesHandler.DeleteDatabaseRow)

	// Notebooks API
	mux.HandleFunc("GET /api/notebooks", notesHandler.ListNotebooks)
	mux.HandleFunc("POST /api/notebooks", notesHandler.CreateNotebook)
	mux.HandleFunc("PATCH /api/notebooks/{id}", notesHandler.UpdateNotebook)
	mux.HandleFunc("PUT /api/notebooks/{id}", notesHandler.UpdateNotebook)
	mux.HandleFunc("DELETE /api/notebooks/{id}", notesHandler.DeleteNotebook)

	// Trash API
	mux.HandleFunc("GET /api/trash", notesHandler.ListTrash)
	mux.HandleFunc("DELETE /api/trash", notesHandler.EmptyTrash)
	mux.HandleFunc("POST /api/trash/notes/{id}/restore", notesHandler.RestoreNote)
	mux.HandleFunc("DELETE /api/trash/notes/{id}", notesHandler.PurgeNote)
	mux.HandleFunc("POST /api/trash/notebooks/{id}/restore", notesHandler.RestoreNotebook)
	mux.HandleFunc("DELETE /api/trash/notebooks/{id}", notesHandler.PurgeNotebook)

	// Appearance Profile API
	mux.HandleFunc("GET /api/appearance", appearanceHandler.Get)
	mux.HandleFunc("PUT /api/appearance", appearanceHandler.Update)
	mux.HandleFunc("PATCH /api/appearance", appearanceHandler.Update)

	// Attachments API
	mux.HandleFunc("POST /api/attachments", attachmentsHandler.Upload)
	mux.HandleFunc("GET /api/attachments/{id}", attachmentsHandler.Download)
	mux.HandleFunc("DELETE /api/attachments/{id}", attachmentsHandler.Delete)

	// Import & Export API
	mux.HandleFunc("POST /api/import", portabilityHandler.Import)
	mux.HandleFunc("GET /api/notes/{id}/export", portabilityHandler.ExportNote)
	mux.HandleFunc("GET /api/notebooks/{id}/export", portabilityHandler.ExportNotebook)

	// Embedded SPA static files.
	distFS, err := fs.Sub(web.DistFS, "dist")
	if err != nil {
		log.Fatalf("embed dist fs: %v", err)
	}
	fileServer := http.FileServer(http.FS(distFS))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			httpx.WriteError(w, http.StatusNotFound, "not found")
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

	return mux
}
