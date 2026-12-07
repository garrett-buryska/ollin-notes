package notes

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Space controls top-level workspace organization (Private vs Household).
type Space string

const (
	SpacePrivate   Space = "private"
	SpaceHousehold Space = "household"
)

// ParseSpace validates a Space string ("private" or "household").
func ParseSpace(raw string) (Space, bool) {
	switch Space(raw) {
	case SpacePrivate, SpaceHousehold:
		return Space(raw), true
	default:
		return "", false
	}
}

func parseSpace(raw string) (Space, bool) {
	return ParseSpace(raw)
}

// Notebook represents a hierarchical folder inside a Space.
type Notebook struct {
	ID            string    `json:"id"`
	OwnerID       string    `json:"owner_id"`
	OwnerUsername string    `json:"owner_username"`
	Space         Space     `json:"space"`
	ParentID      string    `json:"parent_id,omitempty"`
	Name          string    `json:"name"`
	SortOrder     int        `json:"sort_order"`
	DeletedAt     *time.Time `json:"deleted_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

const notebookSelectColumns = `
	id::text, owner_id::text, owner_username,
	space, COALESCE(parent_id::text, ''), name, sort_order,
	deleted_at, created_at, updated_at
`

func scanNotebook(row pgx.Row) (Notebook, error) {
	var nb Notebook
	err := row.Scan(
		&nb.ID,
		&nb.OwnerID,
		&nb.OwnerUsername,
		&nb.Space,
		&nb.ParentID,
		&nb.Name,
		&nb.SortOrder,
		&nb.DeletedAt,
		&nb.CreatedAt,
		&nb.UpdatedAt,
	)
	return nb, err
}

func (h *Handler) enrichNotebookUsernames(ctx context.Context, list []Notebook) {
	if len(list) == 0 || h.core == nil || !h.core.Enabled() {
		return
	}
	usernames := h.core.MemberUsernames(ctx)
	if len(usernames) == 0 {
		return
	}
	for i := range list {
		if name, ok := usernames[list[i].OwnerID]; ok && name != "" {
			list[i].OwnerUsername = name
		}
	}
}

func (h *Handler) fetchNotebookByID(ctx context.Context, id string) (Notebook, error) {
	parsedID, err := uuid.Parse(id)
	if err != nil {
		return Notebook{}, pgx.ErrNoRows
	}
	nb, err := scanNotebook(h.pool.QueryRow(ctx, `
		SELECT `+notebookSelectColumns+`
		FROM notebooks
		WHERE id = $1
		  AND deleted_at IS NULL
	`, parsedID))
	if err != nil {
		return Notebook{}, err
	}
	slice := []Notebook{nb}
	h.enrichNotebookUsernames(ctx, slice)
	return slice[0], nil
}

func (h *Handler) fetchAccessibleNotebook(ctx context.Context, id string, member auth.Member) (Notebook, int, string) {
	existing, err := h.fetchNotebookByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && existing.Space == SpacePrivate && existing.OwnerID != member.ID) {
		return Notebook{}, http.StatusNotFound, "notebook not found"
	}
	if err != nil {
		return Notebook{}, http.StatusInternalServerError, "database error"
	}
	return existing, 0, ""
}

func canManageNotebook(nb Notebook, member auth.Member) bool {
	if nb.OwnerID == member.ID {
		return true
	}
	return nb.Space == SpaceHousehold && member.Role == auth.RoleAdmin
}

func nullableUUID(raw string) any {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	return raw
}

func (h *Handler) wouldCreateNotebookCycle(ctx context.Context, notebookID, newParentID string) (bool, error) {
	if notebookID == newParentID {
		return true, nil
	}
	var createsCycle bool
	err := h.pool.QueryRow(ctx, `
		WITH RECURSIVE ancestors AS (
			SELECT id, parent_id
			FROM notebooks
			WHERE id = $1::uuid
			UNION ALL
			SELECT n.id, n.parent_id
			FROM notebooks n
			JOIN ancestors a ON n.id = a.parent_id
		)
		SELECT EXISTS (SELECT 1 FROM ancestors WHERE id = $2::uuid)
	`, newParentID, notebookID).Scan(&createsCycle)
	return createsCycle, err
}

// ListNotebooks returns all Notebooks the authenticated Member can access.
func (h *Handler) ListNotebooks(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	spaceParam := strings.TrimSpace(r.URL.Query().Get("space"))
	if spaceParam != "" {
		if _, valid := parseSpace(spaceParam); !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid space")
			return
		}
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT `+notebookSelectColumns+`
		FROM notebooks
		WHERE deleted_at IS NULL
		  AND (space = 'household' OR owner_id = $1)
		  AND ($2 = '' OR space = $2)
		ORDER BY sort_order ASC, name ASC, created_at ASC
	`, member.ID, spaceParam)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	items := make([]Notebook, 0)
	for rows.Next() {
		nb, err := scanNotebook(rows)
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		items = append(items, nb)
	}
	if err := rows.Err(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	h.enrichNotebookUsernames(r.Context(), items)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"notebooks": items})
}

// CreateNotebook creates a new Notebook in a Private or Household Space.
func (h *Handler) CreateNotebook(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	var req struct {
		Name      string `json:"name"`
		Space     string `json:"space"`
		ParentID  string `json:"parent_id"`
		SortOrder int    `json:"sort_order"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		httpx.WriteError(w, http.StatusBadRequest, "name is required")
		return
	}

	var parentSpace Space
	req.ParentID = strings.TrimSpace(req.ParentID)
	if req.ParentID != "" {
		parent, status, msg := h.fetchAccessibleNotebook(r.Context(), req.ParentID, member)
		if status != 0 {
			httpx.WriteError(w, status, msg)
			return
		}
		parentSpace = parent.Space
	}

	space := SpacePrivate
	if req.Space != "" {
		parsed, valid := parseSpace(req.Space)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid space")
			return
		}
		space = parsed
	} else if parentSpace != "" {
		space = parentSpace
	}

	if parentSpace != "" && parentSpace != space {
		httpx.WriteError(w, http.StatusBadRequest, "notebook must be in the same space as its parent")
		return
	}

	var id string
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO notebooks (owner_id, owner_username, space, parent_id, name, sort_order)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id::text
	`, member.ID, member.Username, string(space), nullableUUID(req.ParentID), req.Name, req.SortOrder).Scan(&id)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to create notebook")
		return
	}

	nb, err := h.fetchNotebookByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load created notebook")
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"notebook": nb})
}

// UpdateNotebook renames, moves, or nests an accessible Notebook.
func (h *Handler) UpdateNotebook(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	var req struct {
		Name      *string `json:"name"`
		ParentID  *string `json:"parent_id"`
		Space     *string `json:"space"`
		SortOrder *int    `json:"sort_order"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	existing, status, msg := h.fetchAccessibleNotebook(r.Context(), r.PathValue("id"), member)
	if status != 0 {
		httpx.WriteError(w, status, msg)
		return
	}

	nextName := existing.Name
	if req.Name != nil {
		trimmed := strings.TrimSpace(*req.Name)
		if trimmed == "" {
			httpx.WriteError(w, http.StatusBadRequest, "name is required")
			return
		}
		nextName = trimmed
	}

	nextSpace := existing.Space
	if req.Space != nil {
		parsed, valid := parseSpace(*req.Space)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid space")
			return
		}
		if parsed != existing.Space && !canManageNotebook(existing, member) {
			httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can move a notebook between spaces")
			return
		}
		nextSpace = parsed
	}

	nextParentID := existing.ParentID
	if req.ParentID != nil {
		trimmedParent := strings.TrimSpace(*req.ParentID)
		if trimmedParent == "" {
			nextParentID = ""
		} else {
			parent, status, msg := h.fetchAccessibleNotebook(r.Context(), trimmedParent, member)
			if status != 0 {
				httpx.WriteError(w, status, msg)
				return
			}
			if parent.Space != nextSpace {
				httpx.WriteError(w, http.StatusBadRequest, "notebook must be in the same space as its parent")
				return
			}
			cycle, err := h.wouldCreateNotebookCycle(r.Context(), existing.ID, parent.ID)
			if err != nil {
				httpx.WriteError(w, http.StatusInternalServerError, "database error")
				return
			}
			if cycle {
				httpx.WriteError(w, http.StatusBadRequest, "cannot move notebook into itself or a descendant")
				return
			}
			nextParentID = parent.ID
		}
	}

	nextSortOrder := existing.SortOrder
	if req.SortOrder != nil {
		nextSortOrder = *req.SortOrder
	}

	if _, err := h.pool.Exec(r.Context(), `
		UPDATE notebooks
		SET name = $1, space = $2, parent_id = $3, sort_order = $4, updated_at = now()
		WHERE id = $5::uuid
	`, nextName, string(nextSpace), nullableUUID(nextParentID), nextSortOrder, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to update notebook")
		return
	}

	updated, err := h.fetchNotebookByID(r.Context(), existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load updated notebook")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"notebook": updated})
}

// DeleteNotebook removes a Notebook (child Notebooks cascade; Notes become unfiled).
func (h *Handler) DeleteNotebook(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	existing, status, msg := h.fetchAccessibleNotebook(r.Context(), r.PathValue("id"), member)
	if status != 0 {
		httpx.WriteError(w, status, msg)
		return
	}

	if !canManageNotebook(existing, member) {
		httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can delete this notebook")
		return
	}

	if _, err := h.pool.Exec(r.Context(), `
		WITH RECURSIVE descendants AS (
			SELECT id FROM notebooks WHERE id = $1::uuid
			UNION ALL
			SELECT n.id FROM notebooks n
			JOIN descendants d ON n.parent_id = d.id
		),
		soft_deleted AS (
			UPDATE notebooks
			SET deleted_at = now(), updated_at = now()
			WHERE id IN (SELECT id FROM descendants)
			  AND deleted_at IS NULL
			RETURNING id
		)
		UPDATE notes
		SET parent_notebook_id = NULL, updated_at = now()
		WHERE parent_notebook_id IN (SELECT id FROM soft_deleted)
	`, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to delete notebook")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}
