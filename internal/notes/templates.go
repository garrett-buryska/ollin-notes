package notes

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
)

// InstantiateTemplate creates a new Note by copying an accessible Template Note into a target Space/Notebook.
func (h *Handler) InstantiateTemplate(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	tpl, ok := h.fetchAccessibleNote(w, r, member)
	if !ok {
		return
	}
	if !tpl.IsTemplate {
		httpx.WriteError(w, http.StatusBadRequest, "note is not a template")
		return
	}

	var req struct {
		Title            *string `json:"title"`
		Space            *string `json:"space"`
		ParentNotebookID *string `json:"parent_notebook_id"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil && err != io.EOF {
		httpx.WriteError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	var parentNotebookID string
	var notebookSpace Space
	if req.ParentNotebookID != nil && strings.TrimSpace(*req.ParentNotebookID) != "" {
		nb, status, msg := h.fetchAccessibleNotebook(r.Context(), strings.TrimSpace(*req.ParentNotebookID), member)
		if status != 0 {
			httpx.WriteError(w, status, msg)
			return
		}
		parentNotebookID = nb.ID
		notebookSpace = nb.Space
	}

	space := SpacePrivate
	if req.Space != nil && *req.Space != "" {
		parsed, valid := parseSpace(*req.Space)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid space")
			return
		}
		space = parsed
	} else if notebookSpace != "" {
		space = notebookSpace
	}

	if notebookSpace != "" && notebookSpace != space {
		httpx.WriteError(w, http.StatusBadRequest, "note space must match parent notebook space")
		return
	}

	vis := VisibilityPrivate
	if space == SpaceHousehold {
		vis = VisibilityHouseholdEdit
	}

	title := tpl.Title
	if req.Title != nil && strings.TrimSpace(*req.Title) != "" {
		title = strings.TrimSpace(*req.Title)
	}
	tags := tpl.Tags
	if tags == nil {
		tags = []string{}
	}

	var noteID string
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO notes (
			owner_id, owner_username, last_edited_by, last_edited_by_username,
			title, body, kind, space, parent_notebook_id,
			is_pinned, is_template, visibility, tags
		)
		VALUES ($1, $2, $1, $2, $3, $4, $5, $6, $7, FALSE, FALSE, $8, $9)
		RETURNING id::text
	`, member.ID, member.Username, title, tpl.Body, string(tpl.Kind), string(space),
		nullableUUID(parentNotebookID), string(vis), tags).Scan(&noteID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to instantiate template")
		return
	}

	if err := h.syncNoteLinks(r.Context(), noteID, title, tpl.Body, member); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to index note links")
		return
	}

	created, err := h.fetchNoteByID(r.Context(), noteID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load instantiated note")
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"note": created})
}
