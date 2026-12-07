package notes

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const maxVersionsPerNote = 50

// NoteVersion represents a point-in-time snapshot of a Note's content.
type NoteVersion struct {
	ID               string    `json:"id"`
	NoteID           string    `json:"note_id"`
	Title            string    `json:"title"`
	Body             string    `json:"body"`
	Kind             Kind      `json:"kind"`
	Tags             []string  `json:"tags"`
	EditedBy         string    `json:"edited_by"`
	EditedByUsername string    `json:"edited_by_username,omitempty"`
	CreatedAt        time.Time `json:"created_at"`
}

func isSignificantEdit(existing Note, nextTitle, nextBody string, nextKind Kind, nextTags []string) bool {
	if existing.Title != nextTitle || existing.Body != nextBody || existing.Kind != nextKind {
		return true
	}
	return !slices.Equal(existing.Tags, nextTags)
}

func (h *Handler) recordVersionSnapshot(ctx context.Context, note Note, fallbackEditor auth.Member) error {
	tags := note.Tags
	if tags == nil {
		tags = []string{}
	}
	editedBy := note.LastEditedBy
	editedByUsername := note.LastEditedByUsername
	if editedBy == "" {
		editedBy = note.OwnerID
		editedByUsername = note.OwnerUsername
	}
	if editedBy == "" {
		editedBy = fallbackEditor.ID
		editedByUsername = fallbackEditor.Username
	}
	if _, err := h.pool.Exec(ctx, `
		INSERT INTO note_versions (note_id, title, body, kind, tags, edited_by, edited_by_username)
		VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7)
	`, note.ID, note.Title, note.Body, string(note.Kind), tags, editedBy, editedByUsername); err != nil {
		return err
	}

	_, err := h.pool.Exec(ctx, `
		DELETE FROM note_versions
		WHERE note_id = $1::uuid
		  AND id NOT IN (
			SELECT id FROM note_versions
			WHERE note_id = $1::uuid
			ORDER BY created_at DESC, id DESC
			LIMIT $2
		  )
	`, note.ID, maxVersionsPerNote)
	return err
}

// ListVersions returns up to 50 recent snapshots for an accessible Note.
func (h *Handler) ListVersions(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	note, ok := h.fetchAccessibleNote(w, r, member)
	if !ok {
		return
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT id::text, note_id::text, title, body, kind, tags, edited_by::text, edited_by_username, created_at
		FROM note_versions
		WHERE note_id = $1::uuid
		ORDER BY created_at DESC, id DESC
		LIMIT $2
	`, note.ID, maxVersionsPerNote)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	versions := make([]NoteVersion, 0)
	for rows.Next() {
		var v NoteVersion
		if err := rows.Scan(
			&v.ID, &v.NoteID, &v.Title, &v.Body, &v.Kind, &v.Tags,
			&v.EditedBy, &v.EditedByUsername, &v.CreatedAt,
		); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to read version")
			return
		}
		if v.Tags == nil {
			v.Tags = []string{}
		}
		versions = append(versions, v)
	}
	if err := rows.Err(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	if h.core != nil && h.core.Enabled() && len(versions) > 0 {
		usernames := h.core.MemberUsernames(r.Context())
		for i := range versions {
			if name, ok := usernames[versions[i].EditedBy]; ok && name != "" {
				versions[i].EditedByUsername = name
			}
		}
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"versions": versions})
}

// RestoreVersion restores a selected snapshot onto an accessible, editable Note.
func (h *Handler) RestoreVersion(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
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

	versionID := r.PathValue("versionId")
	if _, err := uuid.Parse(versionID); err != nil {
		httpx.WriteError(w, http.StatusNotFound, "version not found")
		return
	}

	var v NoteVersion
	err := h.pool.QueryRow(r.Context(), `
		SELECT id::text, note_id::text, title, body, kind, tags, edited_by::text, edited_by_username, created_at
		FROM note_versions
		WHERE id = $1::uuid AND note_id = $2::uuid
	`, versionID, existing.ID).Scan(
		&v.ID, &v.NoteID, &v.Title, &v.Body, &v.Kind, &v.Tags,
		&v.EditedBy, &v.EditedByUsername, &v.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.WriteError(w, http.StatusNotFound, "version not found")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	if v.Tags == nil {
		v.Tags = []string{}
	}

	if isSignificantEdit(existing, v.Title, v.Body, v.Kind, v.Tags) {
		if err := h.recordVersionSnapshot(r.Context(), existing, member); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to snapshot note version")
			return
		}
	}

	if _, err := h.pool.Exec(r.Context(), `
		UPDATE notes
		SET title = $1, body = $2, kind = $3, tags = $4,
		    last_edited_by = $5, last_edited_by_username = $6, updated_at = now()
		WHERE id = $7::uuid
	`, v.Title, v.Body, string(v.Kind), v.Tags, member.ID, member.Username, existing.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to restore note version")
		return
	}

	if err := h.syncNoteLinks(r.Context(), existing.ID, v.Title, v.Body, member); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to index note links")
		return
	}

	updated, err := h.fetchNoteByID(r.Context(), existing.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load restored note")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"note": updated})
}
