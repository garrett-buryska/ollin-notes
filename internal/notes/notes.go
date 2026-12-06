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

// Note represents a Member's Markdown note stored in PostgreSQL.
type Note struct {
	ID                   string     `json:"id"`
	OwnerID              string     `json:"owner_id"`
	OwnerUsername        string     `json:"owner_username"`
	LastEditedBy         string     `json:"last_edited_by,omitempty"`
	LastEditedByUsername string     `json:"last_edited_by_username,omitempty"`
	Title                string     `json:"title"`
	Body                 string     `json:"body"`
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
	Title      string   `json:"title"`
	Body       string   `json:"body"`
	Visibility string   `json:"visibility"`
	Tags       []string `json:"tags"`
}

func decodeNoteInput(w http.ResponseWriter, r *http.Request) (noteInput, bool) {
	var req noteInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid request body")
		return noteInput{}, false
	}

	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" {
		httpx.WriteError(w, http.StatusBadRequest, "title is required")
		return noteInput{}, false
	}
	return req, true
}

const noteSelectColumns = `
	id::text, owner_id::text, owner_username,
	COALESCE(last_edited_by::text, ''), last_edited_by_username,
	title, body, visibility, tags, created_at, updated_at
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
	`, parsedID))
	if err != nil {
		return Note{}, err
	}
	slice := []Note{n}
	h.enrichUsernames(ctx, slice)
	return slice[0], nil
}

func normalizeTags(raw []string) []string {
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

func (h *Handler) recordSharedAudit(ctx context.Context, member auth.Member, action string, n Note, oldVis, newVis Visibility) {
	if h.core == nil || !h.core.Enabled() {
		return
	}

	// Only record shared note mutations; private note titles and contents are never logged.
	var auditVis string
	switch {
	case oldVis == "":
		if newVis == "" || newVis == VisibilityPrivate {
			return
		}
		auditVis = string(newVis)
	case newVis == "":
		if oldVis == VisibilityPrivate {
			return
		}
		auditVis = string(oldVis)
	default:
		if oldVis == VisibilityPrivate && newVis == VisibilityPrivate {
			return
		}
		auditVis = string(newVis)
	}

	var meta map[string]any
	if oldVis != "" && newVis != "" && oldVis != newVis {
		meta = map[string]any{
			"old_visibility": string(oldVis),
			"new_visibility": string(newVis),
		}
	}

	_ = h.core.RecordAudit(ctx, core.AuditInput{
		ActorID:       member.ID,
		ActorUsername: member.Username,
		Category:      "note",
		Action:        action,
		TargetType:    "note",
		TargetID:      n.ID,
		TargetLabel:   n.Title,
		Visibility:    auditVis,
		Metadata:      meta,
	})
}

func (h *Handler) recordSecurityDenial(ctx context.Context, member auth.Member, n Note, reason string) {
	if h.core == nil || !h.core.Enabled() {
		return
	}
	label := n.Title
	if n.Visibility == VisibilityPrivate {
		label = ""
	}
	_ = h.core.RecordAudit(ctx, core.AuditInput{
		ActorID:       member.ID,
		ActorUsername: member.Username,
		Category:      "note",
		Action:        "note.access_denied",
		TargetType:    "note",
		TargetID:      n.ID,
		TargetLabel:   label,
		Visibility:    string(n.Visibility),
		Metadata:      map[string]any{"reason": reason},
	})
}

// List returns all Notes the authenticated Member is authorized to view.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	tagFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("tag")))
	searchQuery := strings.TrimSpace(r.URL.Query().Get("q"))

	rows, err := h.pool.Query(r.Context(), `
		SELECT `+noteSelectColumns+`
		FROM notes
		WHERE (owner_id = $1 OR visibility IN ('household_view', 'household_edit'))
		  AND ($2 = '' OR $2 = ANY(tags))
		  AND ($3 = '' OR search_vector @@ websearch_to_tsquery('english', $3))
		ORDER BY
			CASE WHEN $3 = '' THEN 0 ELSE ts_rank(search_vector, websearch_to_tsquery('english', $3)) END DESC,
			updated_at DESC,
			created_at DESC
	`, member.ID, tagFilter, searchQuery)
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

// Create inserts a new Note owned by the authenticated Member (Private by default).
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	input, ok := decodeNoteInput(w, r)
	if !ok {
		return
	}

	vis := VisibilityPrivate
	if input.Visibility != "" {
		parsed, valid := parseVisibility(input.Visibility)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid visibility")
			return
		}
		vis = parsed
	}

	tags := normalizeTags(input.Tags)

	var id string
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO notes (owner_id, owner_username, last_edited_by, last_edited_by_username, title, body, visibility, tags)
		VALUES ($1, $2, $1, $2, $3, $4, $5, $6)
		RETURNING id::text
	`, member.ID, member.Username, input.Title, input.Body, string(vis), tags).Scan(&id)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to create note")
		return
	}

	n, err := h.fetchNoteByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load created note")
		return
	}

	h.recordSharedAudit(r.Context(), member, "note.created", n, "", n.Visibility)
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

// Update modifies the title and Markdown body of an editable Note.
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	input, ok := decodeNoteInput(w, r)
	if !ok {
		return
	}

	existing, ok := h.fetchAccessibleNote(w, r, member)
	if !ok {
		return
	}

	if existing.OwnerID != member.ID && existing.Visibility == VisibilityHouseholdView {
		h.recordSecurityDenial(r.Context(), member, existing, "edit_read_only")
		httpx.WriteError(w, http.StatusForbidden, "note is read-only")
		return
	}

	nextVis := existing.Visibility
	if input.Visibility != "" {
		parsed, valid := parseVisibility(input.Visibility)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid visibility")
			return
		}
		if parsed != existing.Visibility && !canManageVisibilityOrDelete(existing, member) {
			h.recordSecurityDenial(r.Context(), member, existing, "change_visibility_forbidden")
			httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can change visibility")
			return
		}
		nextVis = parsed
	}

	nextTags := existing.Tags
	if input.Tags != nil {
		nextTags = normalizeTags(input.Tags)
	}

	_, err := h.pool.Exec(r.Context(), `
		UPDATE notes
		SET title = $1, body = $2, visibility = $3, tags = $4, last_edited_by = $5, last_edited_by_username = $6, updated_at = now()
		WHERE id = $7::uuid
	`, input.Title, input.Body, string(nextVis), nextTags, member.ID, member.Username, existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to update note")
		return
	}

	updated, err := h.fetchNoteByID(r.Context(), existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load updated note")
		return
	}

	h.recordSharedAudit(r.Context(), member, "note.updated", updated, existing.Visibility, updated.Visibility)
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
		h.recordSecurityDenial(r.Context(), member, existing, "change_visibility_forbidden")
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

	updated, err := h.fetchNoteByID(r.Context(), existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load updated note")
		return
	}

	h.recordSharedAudit(r.Context(), member, "note.visibility_changed", updated, existing.Visibility, updated.Visibility)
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
		h.recordSecurityDenial(r.Context(), member, existing, "delete_forbidden")
		httpx.WriteError(w, http.StatusForbidden, "only the owner or an admin can delete this note")
		return
	}

	if _, err := h.pool.Exec(r.Context(), `DELETE FROM notes WHERE id = $1::uuid`, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to delete note")
		return
	}

	h.recordSharedAudit(r.Context(), member, "note.deleted", existing, existing.Visibility, "")
	w.WriteHeader(http.StatusNoContent)
}
