package notes

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/core"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Visibility controls who in the Household can access a Note.
type Visibility string

const (
	VisibilityPrivate       Visibility = "private"
	VisibilityHouseholdView Visibility = "household_view"
	VisibilityHouseholdEdit Visibility = "household_edit"
)

func parseVisibility(raw string) (Visibility, bool) {
	switch Visibility(raw) {
	case VisibilityPrivate, VisibilityHouseholdView, VisibilityHouseholdEdit:
		return Visibility(raw), true
	default:
		return "", false
	}
}

// Kind discriminates between Document, Database, and Canvas Notes.
type Kind string

const (
	KindDocument Kind = "document"
	KindDatabase Kind = "database"
	KindCanvas   Kind = "canvas"
)

func parseKind(raw string) (Kind, bool) {
	switch Kind(raw) {
	case KindDocument, KindDatabase, KindCanvas:
		return Kind(raw), true
	default:
		return "", false
	}
}

// Note represents a unified item (document, database, or canvas) stored in PostgreSQL.
type Note struct {
	ID                   string     `json:"id"`
	OwnerID              string     `json:"owner_id"`
	OwnerUsername        string     `json:"owner_username"`
	LastEditedBy         string     `json:"last_edited_by,omitempty"`
	LastEditedByUsername string     `json:"last_edited_by_username,omitempty"`
	Title                string     `json:"title"`
	Body                 string     `json:"body"`
	Kind                 Kind       `json:"kind"`
	Space                Space      `json:"space"`
	ParentNotebookID     string     `json:"parent_notebook_id,omitempty"`
	ParentDatabaseID     string     `json:"parent_database_id,omitempty"`
	IsPinned             bool       `json:"is_pinned"`
	IsTemplate           bool       `json:"is_template"`
	DeletedAt            *time.Time `json:"deleted_at,omitempty"`
	Visibility           Visibility `json:"visibility"`
	Tags                 []string   `json:"tags"`
	CreatedAt            time.Time  `json:"created_at"`
	UpdatedAt            time.Time  `json:"updated_at"`
}

// Handler serves HTTP endpoints for Notes.
type Handler struct {
	pool *pgxpool.Pool
	core *core.Client
}

// NewHandler creates a notes Handler.
func NewHandler(pool *pgxpool.Pool, coreClient *core.Client) *Handler {
	return &Handler{pool: pool, core: coreClient}
}

type noteInput struct {
	Title            *string  `json:"title"`
	Body             *string  `json:"body"`
	Visibility       *string  `json:"visibility"`
	Tags             []string `json:"tags"`
	Kind             *string  `json:"kind"`
	Space            *string  `json:"space"`
	ParentNotebookID *string  `json:"parent_notebook_id"`
	ParentDatabaseID *string  `json:"parent_database_id"`
	IsPinned         *bool    `json:"is_pinned"`
	IsTemplate       *bool    `json:"is_template"`
}

func decodeNoteInput(w http.ResponseWriter, r *http.Request, requireTitle bool) (noteInput, bool) {
	var req noteInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid request body")
		return noteInput{}, false
	}

	if req.Title != nil {
		trimmed := strings.TrimSpace(*req.Title)
		req.Title = &trimmed
	}
	if requireTitle && (req.Title == nil || *req.Title == "") {
		httpx.WriteError(w, http.StatusBadRequest, "title is required")
		return noteInput{}, false
	}
	if !requireTitle && req.Title != nil && *req.Title == "" {
		httpx.WriteError(w, http.StatusBadRequest, "title is required")
		return noteInput{}, false
	}
	return req, true
}

const noteSelectColumns = `
	id::text, owner_id::text, owner_username,
	COALESCE(last_edited_by::text, ''), last_edited_by_username,
	title, body, kind, space,
	COALESCE(parent_notebook_id::text, ''), COALESCE(parent_database_id::text, ''),
	is_pinned, is_template, deleted_at,
	visibility, tags, created_at, updated_at
`

func scanNote(row pgx.Row) (Note, error) {
	var n Note
	err := row.Scan(
		&n.ID,
		&n.OwnerID,
		&n.OwnerUsername,
		&n.LastEditedBy,
		&n.LastEditedByUsername,
		&n.Title,
		&n.Body,
		&n.Kind,
		&n.Space,
		&n.ParentNotebookID,
		&n.ParentDatabaseID,
		&n.IsPinned,
		&n.IsTemplate,
		&n.DeletedAt,
		&n.Visibility,
		&n.Tags,
		&n.CreatedAt,
		&n.UpdatedAt,
	)
	if n.Tags == nil {
		n.Tags = []string{}
	}
	return n, err
}

func (h *Handler) enrichUsernames(ctx context.Context, notesList []Note) {
	if len(notesList) == 0 || h.core == nil || !h.core.Enabled() {
		return
	}
	usernames := h.core.MemberUsernames(ctx)
	if len(usernames) == 0 {
		return
	}
	for i := range notesList {
		if name, ok := usernames[notesList[i].OwnerID]; ok && name != "" {
			notesList[i].OwnerUsername = name
		}
		if notesList[i].LastEditedBy != "" {
			if name, ok := usernames[notesList[i].LastEditedBy]; ok && name != "" {
				notesList[i].LastEditedByUsername = name
			}
		}
	}
}

func (h *Handler) fetchNoteByID(ctx context.Context, id string) (Note, error) {
	parsedID, err := uuid.Parse(id)
	if err != nil {
		return Note{}, pgx.ErrNoRows
	}
	n, err := scanNote(h.pool.QueryRow(ctx, `
		SELECT `+noteSelectColumns+`
		FROM notes
		WHERE id = $1
		  AND deleted_at IS NULL
	`, parsedID))
	if err != nil {
		return Note{}, err
	}
	slice := []Note{n}
	h.enrichUsernames(ctx, slice)
	return slice[0], nil
}

// NormalizeTags lowercases, trims, and deduplicates a slice of tags.
func NormalizeTags(raw []string) []string {
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, t := range raw {
		clean := strings.ToLower(strings.TrimSpace(t))
		if clean == "" {
			continue
		}
		if _, exists := seen[clean]; exists {
			continue
		}
		seen[clean] = struct{}{}
		out = append(out, clean)
	}
	return out
}

func normalizeTags(raw []string) []string {
	return NormalizeTags(raw)
}

func (h *Handler) fetchAccessibleNote(w http.ResponseWriter, r *http.Request, member auth.Member) (Note, bool) {
	existing, err := h.fetchNoteByID(r.Context(), r.PathValue("id"))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && existing.OwnerID != member.ID && existing.Visibility == VisibilityPrivate) {
		httpx.WriteError(w, http.StatusNotFound, "note not found")
		return Note{}, false
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return Note{}, false
	}
	return existing, true
}

// List returns all Notes the authenticated Member is authorized to view,
// supporting both GET /api/notes and GET /api/notes/search with tsvector
// full-text search and optional Space, Notebook, kind, and Tag filters.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	tagFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("tag")))
	searchQuery := strings.TrimSpace(r.URL.Query().Get("q"))
	spaceFilter := strings.TrimSpace(r.URL.Query().Get("space"))
	if spaceFilter != "" {
		if _, valid := parseSpace(spaceFilter); !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid space")
			return
		}
	}
	kindFilter := strings.TrimSpace(r.URL.Query().Get("kind"))
	if kindFilter != "" {
		if _, valid := parseKind(kindFilter); !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid kind")
			return
		}
	}
	notebookFilter := strings.TrimSpace(r.URL.Query().Get("notebook_id"))
	if notebookFilter != "" && notebookFilter != "unfiled" {
		if _, err := uuid.Parse(notebookFilter); err != nil {
			httpx.WriteError(w, http.StatusBadRequest, "invalid notebook_id")
			return
		}
	}
	templateFilter := strings.TrimSpace(r.URL.Query().Get("is_template"))
	if templateFilter != "" && templateFilter != "true" && templateFilter != "false" {
		httpx.WriteError(w, http.StatusBadRequest, "invalid is_template")
		return
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT `+noteSelectColumns+`
		FROM notes
		WHERE deleted_at IS NULL
		  AND (owner_id = $1 OR visibility IN ('household_view', 'household_edit'))
		  AND ($2 = '' OR EXISTS (
		      SELECT 1 FROM unnest(tags) AS t
		      WHERE t = $2 OR LEFT(t, LENGTH($2) + 1) = $2 || '/'
		  ))
		  AND ($3 = '' OR search_vector @@ websearch_to_tsquery('english', $3))
		  AND ($4 = '' OR space = $4)
		  AND ($5 = '' OR kind = $5)
		  AND ($6 = '' OR ($6 = 'unfiled' AND parent_notebook_id IS NULL) OR parent_notebook_id::text = $6)
		  AND ($7 = '' OR ($7 = 'true' AND is_template = TRUE) OR ($7 = 'false' AND is_template = FALSE))
		ORDER BY
			is_pinned DESC,
			CASE WHEN $3 = '' THEN 0 ELSE ts_rank(search_vector, websearch_to_tsquery('english', $3)) END DESC,
			updated_at DESC,
			created_at DESC
	`, member.ID, tagFilter, searchQuery, spaceFilter, kindFilter, notebookFilter, templateFilter)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	items := make([]Note, 0)
	for rows.Next() {
		n, err := scanNote(rows)
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		items = append(items, n)
	}
	if err := rows.Err(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	h.enrichUsernames(r.Context(), items)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"notes": items})
}

// Create inserts a new unified Note owned by the authenticated Member.
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	input, ok := decodeNoteInput(w, r, true)
	if !ok {
		return
	}

	kind := KindDocument
	if input.Kind != nil && *input.Kind != "" {
		parsed, valid := parseKind(*input.Kind)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid kind")
			return
		}
		kind = parsed
	}

	var parentNotebookID string
	var notebookSpace Space
	if input.ParentNotebookID != nil && strings.TrimSpace(*input.ParentNotebookID) != "" {
		nb, status, msg := h.fetchAccessibleNotebook(r.Context(), strings.TrimSpace(*input.ParentNotebookID), member)
		if status != 0 {
			httpx.WriteError(w, status, msg)
			return
		}
		parentNotebookID = nb.ID
		notebookSpace = nb.Space
	}

	space := SpacePrivate
	if input.Space != nil && *input.Space != "" {
		parsed, valid := parseSpace(*input.Space)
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
	if input.Visibility != nil && *input.Visibility != "" {
		parsed, valid := parseVisibility(*input.Visibility)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid visibility")
			return
		}
		vis = parsed
	}

	var parentDatabaseID string
	if input.ParentDatabaseID != nil && strings.TrimSpace(*input.ParentDatabaseID) != "" {
		if _, err := uuid.Parse(strings.TrimSpace(*input.ParentDatabaseID)); err != nil {
			httpx.WriteError(w, http.StatusBadRequest, "invalid parent_database_id")
			return
		}
		parentDatabaseID = strings.TrimSpace(*input.ParentDatabaseID)
	}

	body := ""
	if input.Body != nil {
		body = *input.Body
	}
	isPinned := input.IsPinned != nil && *input.IsPinned
	isTemplate := input.IsTemplate != nil && *input.IsTemplate
	tags := mergeTagsForSave(nil, "", input.Tags, body)

	var id string
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO notes (
			owner_id, owner_username, last_edited_by, last_edited_by_username,
			title, body, kind, space, parent_notebook_id, parent_database_id,
			is_pinned, is_template, visibility, tags
		)
		VALUES ($1, $2, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		RETURNING id::text
	`, member.ID, member.Username, *input.Title, body, string(kind), string(space),
		nullableUUID(parentNotebookID), nullableUUID(parentDatabaseID),
		isPinned, isTemplate, string(vis), tags).Scan(&id)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to create note")
		return
	}

	if err := h.syncNoteLinks(r.Context(), id, *input.Title, body, member); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to index note links")
		return
	}

	if kind == KindDatabase {
		_, _ = h.pool.Exec(r.Context(), `
			INSERT INTO database_views (database_id, name, type, config, sort_order)
			VALUES ($1, 'Table', 'table', '{}'::jsonb, 0)
		`, id)
	}

	n, err := h.fetchNoteByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load created note")
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"note": n})
}

// Get returns a single Note if the authenticated Member is authorized to view it.
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	parsedID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "note not found")
		return
	}

	n, err := scanNote(h.pool.QueryRow(r.Context(), `
		SELECT `+noteSelectColumns+`
		FROM notes
		WHERE id = $1
		  AND deleted_at IS NULL
		  AND (owner_id = $2 OR visibility IN ('household_view', 'household_edit'))
	`, parsedID, member.ID))
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.WriteError(w, http.StatusNotFound, "note not found")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	slice := []Note{n}
	h.enrichUsernames(r.Context(), slice)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"note": slice[0]})
}

// Update modifies an editable Note (PUT requires title; PATCH allows partial updates).
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	input, ok := decodeNoteInput(w, r, r.Method == http.MethodPut)
	if !ok {
		return
	}

	existing, ok := h.fetchAccessibleNote(w, r, member)
	if !ok {
		return
	}

	if existing.OwnerID != member.ID && existing.Visibility == VisibilityHouseholdView {
		httpx.WriteError(w, http.StatusForbidden, "note is read-only")
		return
	}

	nextTitle := existing.Title
	if input.Title != nil {
		nextTitle = *input.Title
	}
	nextBody := existing.Body
	if input.Body != nil {
		nextBody = *input.Body
	}
	nextKind := existing.Kind
	if input.Kind != nil && *input.Kind != "" {
		parsed, valid := parseKind(*input.Kind)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid kind")
			return
		}
		nextKind = parsed
	}

	nextSpace := existing.Space
	if input.Space != nil && *input.Space != "" {
		parsed, valid := parseSpace(*input.Space)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid space")
			return
		}
		if parsed != existing.Space && !canManageVisibilityOrDelete(existing, member) {
			httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can move a note between spaces")
			return
		}
		nextSpace = parsed
	}

	nextNotebookID := existing.ParentNotebookID
	if input.ParentNotebookID != nil {
		trimmed := strings.TrimSpace(*input.ParentNotebookID)
		if trimmed == "" {
			nextNotebookID = ""
		} else {
			nb, status, msg := h.fetchAccessibleNotebook(r.Context(), trimmed, member)
			if status != 0 {
				httpx.WriteError(w, status, msg)
				return
			}
			if nb.Space != nextSpace {
				httpx.WriteError(w, http.StatusBadRequest, "note space must match parent notebook space")
				return
			}
			nextNotebookID = nb.ID
		}
	}

	nextVis := existing.Visibility
	if input.Visibility != nil && *input.Visibility != "" {
		parsed, valid := parseVisibility(*input.Visibility)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid visibility")
			return
		}
		if parsed != existing.Visibility && !canManageVisibilityOrDelete(existing, member) {
			httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can change visibility")
			return
		}
		nextVis = parsed
	}

	nextTags := mergeTagsForSave(existing.Tags, existing.Body, input.Tags, nextBody)
	nextPinned := existing.IsPinned
	if input.IsPinned != nil {
		nextPinned = *input.IsPinned
	}
	nextTemplate := existing.IsTemplate
	if input.IsTemplate != nil {
		nextTemplate = *input.IsTemplate
	}

	if isSignificantEdit(existing, nextTitle, nextBody, nextKind, nextTags) {
		if err := h.recordVersionSnapshot(r.Context(), existing, member); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to record note version")
			return
		}
	}

	_, err := h.pool.Exec(r.Context(), `
		UPDATE notes
		SET title = $1, body = $2, kind = $3, space = $4, parent_notebook_id = $5,
		    is_pinned = $6, is_template = $7, visibility = $8, tags = $9,
		    last_edited_by = $10, last_edited_by_username = $11, updated_at = now()
		WHERE id = $12::uuid
	`, nextTitle, nextBody, string(nextKind), string(nextSpace), nullableUUID(nextNotebookID),
		nextPinned, nextTemplate, string(nextVis), nextTags, member.ID, member.Username, existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to update note")
		return
	}

	if err := h.syncNoteLinks(r.Context(), existing.ID, nextTitle, nextBody, member); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to index note links")
		return
	}

	updated, err := h.fetchNoteByID(r.Context(), existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load updated note")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"note": updated})
}

func canManageVisibilityOrDelete(n Note, member auth.Member) bool {
	if n.OwnerID == member.ID {
		return true
	}
	return n.Visibility == VisibilityHouseholdEdit && member.Role == auth.RoleAdmin
}

// ChangeVisibility updates a Note's visibility (allowed only for the owner, or an Admin on household_edit).
func (h *Handler) ChangeVisibility(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	var req struct {
		Visibility string `json:"visibility"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	vis, valid := parseVisibility(req.Visibility)
	if !valid {
		httpx.WriteError(w, http.StatusBadRequest, "invalid visibility")
		return
	}

	existing, ok := h.fetchAccessibleNote(w, r, member)
	if !ok {
		return
	}

	if !canManageVisibilityOrDelete(existing, member) {
		httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can change visibility")
		return
	}

	if _, err := h.pool.Exec(r.Context(), `
		UPDATE notes
		SET visibility = $1, last_edited_by = $2, last_edited_by_username = $3, updated_at = now()
		WHERE id = $4::uuid
	`, string(vis), member.ID, member.Username, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to update visibility")
		return
	}

	h.resolveDanglingLinksToNote(r.Context(), existing.ID, existing.Title, member.ID)

	updated, err := h.fetchNoteByID(r.Context(), existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load updated note")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"note": updated})
}

// Delete removes a Note (allowed for the owner, or an Admin on household_edit Notes).
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	existing, ok := h.fetchAccessibleNote(w, r, member)
	if !ok {
		return
	}

	if !canManageVisibilityOrDelete(existing, member) {
		httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can delete this note")
		return
	}

	if _, err := h.pool.Exec(r.Context(), `
		UPDATE notes
		SET deleted_at = now(), updated_at = now()
		WHERE (id = $1::uuid OR parent_database_id = $1::uuid)
		  AND deleted_at IS NULL
	`, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to delete note")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}
