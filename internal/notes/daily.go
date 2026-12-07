package notes

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/jackc/pgx/v5"
)

const dailyNotesNotebookName = "Daily Notes"

type dailyNoteRequest struct {
	Date string `json:"date"`
}

// OpenDailyNote idempotently finds or creates the member's private "Daily Notes"
// Notebook and today's (or requested YYYY-MM-DD) Document Note inside it.
func (h *Handler) OpenDailyNote(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	dateStr := time.Now().Format("2006-01-02")
	var req dailyNoteRequest
	if r.Body != nil {
		err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req)
		if err != nil && !errors.Is(err, io.EOF) {
			httpx.WriteError(w, http.StatusBadRequest, "invalid request body")
			return
		}
		if trimmed := strings.TrimSpace(req.Date); trimmed != "" {
			if _, err := time.Parse("2006-01-02", trimmed); err != nil {
				httpx.WriteError(w, http.StatusBadRequest, "invalid date format, expected YYYY-MM-DD")
				return
			}
			dateStr = trimmed
		}
	}

	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer func() { _ = tx.Rollback(r.Context()) }()

	// Serialize per-member daily note creation to guarantee idempotency under concurrent requests.
	if _, err := tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(hashtext($1))`, "daily-note:"+member.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	nb, err := scanNotebook(tx.QueryRow(r.Context(), `
		SELECT `+notebookSelectColumns+`
		FROM notebooks
		WHERE owner_id = $1
		  AND space = 'private'
		  AND parent_id IS NULL
		  AND name = $2
		  AND deleted_at IS NULL
		ORDER BY created_at ASC
		LIMIT 1
	`, member.ID, dailyNotesNotebookName))
	if errors.Is(err, pgx.ErrNoRows) {
		nb, err = scanNotebook(tx.QueryRow(r.Context(), `
			INSERT INTO notebooks (owner_id, owner_username, space, name, sort_order)
			VALUES ($1, $2, 'private', $3, 0)
			RETURNING `+notebookSelectColumns+`
		`, member.ID, member.Username, dailyNotesNotebookName))
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	created := false
	note, err := scanNote(tx.QueryRow(r.Context(), `
		SELECT `+noteSelectColumns+`
		FROM notes
		WHERE owner_id = $1
		  AND parent_notebook_id = $2
		  AND title = $3
		  AND is_template = FALSE
		  AND deleted_at IS NULL
		ORDER BY created_at ASC
		LIMIT 1
	`, member.ID, nb.ID, dateStr))
	if errors.Is(err, pgx.ErrNoRows) {
		created = true
		initialBody := "# " + dateStr + "\n\n"
		note, err = scanNote(tx.QueryRow(r.Context(), `
			INSERT INTO notes (
				owner_id, owner_username, last_edited_by, last_edited_by_username,
				title, body, kind, space, parent_notebook_id, visibility, tags
			)
			VALUES ($1, $2, $1, $2, $3, $4, 'document', 'private', $5, 'private', $6)
			RETURNING `+noteSelectColumns+`
		`, member.ID, member.Username, dateStr, initialBody, nb.ID, []string{"daily"}))
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	nbSlice := []Notebook{nb}
	h.enrichNotebookUsernames(r.Context(), nbSlice)
	noteSlice := []Note{note}
	h.enrichUsernames(r.Context(), noteSlice)

	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	httpx.WriteJSON(w, status, map[string]any{
		"note":     noteSlice[0],
		"notebook": nbSlice[0],
		"created":  created,
	})
}
