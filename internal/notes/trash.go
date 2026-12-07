package notes

import (
	"context"
	"errors"
	"net/http"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PurgeExpiredTrash permanently deletes Notes and Notebooks that have been in Trash for over 30 days.
func PurgeExpiredTrash(ctx context.Context, pool *pgxpool.Pool) error {
	if _, err := pool.Exec(ctx, `
		DELETE FROM notes
		WHERE deleted_at IS NOT NULL
		  AND deleted_at < now() - interval '30 days'
	`); err != nil {
		return err
	}
	if _, err := pool.Exec(ctx, `
		DELETE FROM notebooks
		WHERE deleted_at IS NOT NULL
		  AND deleted_at < now() - interval '30 days'
	`); err != nil {
		return err
	}
	return nil
}

// ListTrash returns soft-deleted Notes and Notebooks visible to the authenticated Member.
func (h *Handler) ListTrash(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	if err := PurgeExpiredTrash(r.Context(), h.pool); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to clean up expired trash")
		return
	}

	noteRows, err := h.pool.Query(r.Context(), `
		SELECT `+noteSelectColumns+`
		FROM notes
		WHERE deleted_at IS NOT NULL
		  AND (owner_id = $1 OR visibility IN ('household_view', 'household_edit'))
		ORDER BY deleted_at DESC
	`, member.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer noteRows.Close()

	trashedNotes := make([]Note, 0)
	for noteRows.Next() {
		n, err := scanNote(noteRows)
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		trashedNotes = append(trashedNotes, n)
	}
	if err := noteRows.Err(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	h.enrichUsernames(r.Context(), trashedNotes)

	nbRows, err := h.pool.Query(r.Context(), `
		SELECT `+notebookSelectColumns+`
		FROM notebooks
		WHERE deleted_at IS NOT NULL
		  AND (space = 'household' OR owner_id = $1)
		ORDER BY deleted_at DESC
	`, member.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer nbRows.Close()

	trashedNotebooks := make([]Notebook, 0)
	for nbRows.Next() {
		nb, err := scanNotebook(nbRows)
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		trashedNotebooks = append(trashedNotebooks, nb)
	}
	if err := nbRows.Err(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	h.enrichNotebookUsernames(r.Context(), trashedNotebooks)

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"notes":     trashedNotes,
		"notebooks": trashedNotebooks,
	})
}

func (h *Handler) fetchTrashedNote(w http.ResponseWriter, r *http.Request, member auth.Member) (Note, bool) {
	parsedID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "note not found")
		return Note{}, false
	}
	existing, err := scanNote(h.pool.QueryRow(r.Context(), `
		SELECT `+noteSelectColumns+`
		FROM notes
		WHERE id = $1 AND deleted_at IS NOT NULL
	`, parsedID))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && existing.OwnerID != member.ID && existing.Visibility == VisibilityPrivate) {
		httpx.WriteError(w, http.StatusNotFound, "note not found")
		return Note{}, false
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return Note{}, false
	}
	if !canManageVisibilityOrDelete(existing, member) {
		httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can manage this trashed note")
		return Note{}, false
	}
	return existing, true
}

// RestoreNote restores a soft-deleted Note from Trash.
func (h *Handler) RestoreNote(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	existing, ok := h.fetchTrashedNote(w, r, member)
	if !ok {
		return
	}

	if _, err := h.pool.Exec(r.Context(), `
		UPDATE notes
		SET deleted_at = NULL,
		    parent_notebook_id = CASE
		        WHEN parent_notebook_id IS NOT NULL AND NOT EXISTS (
		            SELECT 1 FROM notebooks nb WHERE nb.id = notes.parent_notebook_id AND nb.deleted_at IS NULL
		        ) THEN NULL
		        ELSE parent_notebook_id
		    END,
		    updated_at = now()
		WHERE id = $1::uuid
	`, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to restore note")
		return
	}
	if existing.Kind == KindDatabase {
		if _, err := h.pool.Exec(r.Context(), `
			UPDATE notes
			SET deleted_at = NULL, updated_at = now()
			WHERE parent_database_id = $1::uuid AND deleted_at IS NOT NULL
		`, existing.ID); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to restore database rows")
			return
		}
	}

	restored, err := h.fetchNoteByID(r.Context(), existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load restored note")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"note": restored})
}

// PurgeNote permanently deletes a soft-deleted Note from Trash.
func (h *Handler) PurgeNote(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	existing, ok := h.fetchTrashedNote(w, r, member)
	if !ok {
		return
	}

	if _, err := h.pool.Exec(r.Context(), `
		DELETE FROM notes WHERE id = $1::uuid AND deleted_at IS NOT NULL
	`, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to purge note")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) fetchTrashedNotebook(w http.ResponseWriter, r *http.Request, member auth.Member) (Notebook, bool) {
	parsedID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "notebook not found")
		return Notebook{}, false
	}
	existing, err := scanNotebook(h.pool.QueryRow(r.Context(), `
		SELECT `+notebookSelectColumns+`
		FROM notebooks
		WHERE id = $1 AND deleted_at IS NOT NULL
	`, parsedID))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && existing.Space == SpacePrivate && existing.OwnerID != member.ID) {
		httpx.WriteError(w, http.StatusNotFound, "notebook not found")
		return Notebook{}, false
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return Notebook{}, false
	}
	if !canManageNotebook(existing, member) {
		httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can manage this trashed notebook")
		return Notebook{}, false
	}
	return existing, true
}

// RestoreNotebook restores a soft-deleted Notebook from Trash.
func (h *Handler) RestoreNotebook(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	existing, ok := h.fetchTrashedNotebook(w, r, member)
	if !ok {
		return
	}

	if _, err := h.pool.Exec(r.Context(), `
		UPDATE notebooks
		SET deleted_at = NULL,
		    parent_id = CASE
		        WHEN parent_id IS NOT NULL AND NOT EXISTS (
		            SELECT 1 FROM notebooks p WHERE p.id = notebooks.parent_id AND p.deleted_at IS NULL
		        ) THEN NULL
		        ELSE parent_id
		    END,
		    updated_at = now()
		WHERE id = $1::uuid
	`, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to restore notebook")
		return
	}

	restored, err := h.fetchNotebookByID(r.Context(), existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load restored notebook")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"notebook": restored})
}

// PurgeNotebook permanently deletes a soft-deleted Notebook from Trash.
func (h *Handler) PurgeNotebook(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	existing, ok := h.fetchTrashedNotebook(w, r, member)
	if !ok {
		return
	}

	if _, err := h.pool.Exec(r.Context(), `
		DELETE FROM notebooks WHERE id = $1::uuid AND deleted_at IS NOT NULL
	`, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to purge notebook")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// EmptyTrash permanently purges all trashed Notes and Notebooks the Member can manage.
func (h *Handler) EmptyTrash(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	isAdmin := member.Role == auth.RoleAdmin
	if _, err := h.pool.Exec(r.Context(), `
		DELETE FROM notes
		WHERE deleted_at IS NOT NULL
		  AND (owner_id = $1 OR ($2 AND visibility = 'household_edit'))
	`, member.ID, isAdmin); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to empty trash notes")
		return
	}

	if _, err := h.pool.Exec(r.Context(), `
		DELETE FROM notebooks
		WHERE deleted_at IS NOT NULL
		  AND (owner_id = $1 OR ($2 AND space = 'household'))
	`, member.ID, isAdmin); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to empty trash notebooks")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}
