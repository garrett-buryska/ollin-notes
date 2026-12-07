package attachments

import (
	"context"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const maxUploadBytes = 50 << 20 // 50 MiB

// Attachment represents a media file or voice memo attached to a Note.
type Attachment struct {
	ID         string    `json:"id"`
	NoteID     string    `json:"note_id"`
	OwnerID    string    `json:"owner_id"`
	Filename   string    `json:"filename"`
	MimeType   string    `json:"mime_type"`
	ByteSize   int64     `json:"byte_size"`
	StorageKey string    `json:"-"`
	CreatedAt  time.Time `json:"created_at"`
}

// Handler serves HTTP endpoints for Note attachments.
type Handler struct {
	pool    *pgxpool.Pool
	dataDir string
}

// NewHandler creates an attachments Handler backed by pool and dataDir.
func NewHandler(pool *pgxpool.Pool, dataDir string) *Handler {
	cleanDir := strings.TrimSpace(dataDir)
	if cleanDir == "" {
		cleanDir = "./data"
	}
	return &Handler{
		pool:    pool,
		dataDir: filepath.Clean(cleanDir),
	}
}

type parentNote struct {
	ID         string
	OwnerID    string
	Visibility string
}

func (h *Handler) fetchParentNote(ctx context.Context, noteID string) (parentNote, error) {
	parsedID, err := uuid.Parse(noteID)
	if err != nil {
		return parentNote{}, pgx.ErrNoRows
	}
	var pn parentNote
	err = h.pool.QueryRow(ctx, `
		SELECT id::text, owner_id::text, visibility
		FROM notes
		WHERE id = $1
		  AND deleted_at IS NULL
	`, parsedID).Scan(&pn.ID, &pn.OwnerID, &pn.Visibility)
	return pn, err
}

func canViewNote(n parentNote, member auth.Member) bool {
	return n.OwnerID == member.ID || n.Visibility == "household_view" || n.Visibility == "household_edit"
}

func canEditNote(n parentNote, member auth.Member) bool {
	return n.OwnerID == member.ID || n.Visibility == "household_edit"
}

func sanitizeFilename(raw string) string {
	base := filepath.Base(strings.TrimSpace(raw))
	if base == "" || base == "." || base == "/" || base == `\` {
		return "attachment"
	}
	return base
}

func resolveMimeType(headerType, filename string, sniffBuf []byte) string {
	cleanHeader := strings.TrimSpace(headerType)
	if idx := strings.Index(cleanHeader, ";"); idx >= 0 {
		cleanHeader = strings.TrimSpace(cleanHeader[:idx])
	}
	if cleanHeader != "" && cleanHeader != "application/octet-stream" {
		return cleanHeader
	}
	if ext := filepath.Ext(filename); ext != "" {
		if byExt := mime.TypeByExtension(ext); byExt != "" {
			if idx := strings.Index(byExt, ";"); idx >= 0 {
				return strings.TrimSpace(byExt[:idx])
			}
			return byExt
		}
	}
	if len(sniffBuf) > 0 {
		return http.DetectContentType(sniffBuf)
	}
	return "application/octet-stream"
}

// Upload handles multipart file uploads and stores the binary on disk under dataDir.
func (h *Handler) Upload(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes)
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "attachment exceeds 50 MiB limit")
			return
		}
		httpx.WriteError(w, http.StatusBadRequest, "invalid multipart upload")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}

	noteID := strings.TrimSpace(r.FormValue("note_id"))
	if noteID == "" {
		httpx.WriteError(w, http.StatusBadRequest, "note_id is required")
		return
	}

	pn, err := h.fetchParentNote(r.Context(), noteID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !canViewNote(pn, member)) {
		httpx.WriteError(w, http.StatusNotFound, "note not found")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	if !canEditNote(pn, member) {
		httpx.WriteError(w, http.StatusForbidden, "note is read-only")
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "file is required")
		return
	}
	defer file.Close()

	filename := sanitizeFilename(header.Filename)
	attachmentID := uuid.NewString()
	storageKey := filepath.ToSlash(filepath.Join(pn.ID, attachmentID))
	diskPath := filepath.Join(h.dataDir, filepath.FromSlash(storageKey))

	if err := os.MkdirAll(filepath.Dir(diskPath), 0o755); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to prepare attachment storage")
		return
	}

	outFile, err := os.OpenFile(diskPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to create attachment file")
		return
	}

	sniffBuf := make([]byte, 512)
	n, readErr := io.ReadFull(file, sniffBuf)
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
		_ = outFile.Close()
		_ = os.Remove(diskPath)
		httpx.WriteError(w, http.StatusInternalServerError, "failed to read upload")
		return
	}
	sniffBuf = sniffBuf[:n]

	var written int64
	if n > 0 {
		wn, werr := outFile.Write(sniffBuf)
		written += int64(wn)
		if werr != nil {
			_ = outFile.Close()
			_ = os.Remove(diskPath)
			httpx.WriteError(w, http.StatusInternalServerError, "failed to write attachment")
			return
		}
	}
	rest, copyErr := io.Copy(outFile, file)
	written += rest
	closeErr := outFile.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(diskPath)
		httpx.WriteError(w, http.StatusInternalServerError, "failed to write attachment")
		return
	}

	mimeType := resolveMimeType(header.Header.Get("Content-Type"), filename, sniffBuf)

	var att Attachment
	err = h.pool.QueryRow(r.Context(), `
		INSERT INTO note_attachments (id, note_id, owner_id, filename, mime_type, byte_size, storage_key)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7)
		RETURNING id::text, note_id::text, owner_id::text, filename, mime_type, byte_size, storage_key, created_at
	`, attachmentID, pn.ID, member.ID, filename, mimeType, written, storageKey).Scan(
		&att.ID,
		&att.NoteID,
		&att.OwnerID,
		&att.Filename,
		&att.MimeType,
		&att.ByteSize,
		&att.StorageKey,
		&att.CreatedAt,
	)
	if err != nil {
		_ = os.Remove(diskPath)
		httpx.WriteError(w, http.StatusInternalServerError, "failed to save attachment metadata")
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"attachment": att})
}

func (h *Handler) fetchAttachmentWithNote(ctx context.Context, id string) (Attachment, parentNote, error) {
	parsedID, err := uuid.Parse(id)
	if err != nil {
		return Attachment{}, parentNote{}, pgx.ErrNoRows
	}
	var att Attachment
	var pn parentNote
	err = h.pool.QueryRow(ctx, `
		SELECT a.id::text, a.note_id::text, a.owner_id::text, a.filename, a.mime_type, a.byte_size, a.storage_key, a.created_at,
		       n.id::text, n.owner_id::text, n.visibility
		FROM note_attachments a
		JOIN notes n ON n.id = a.note_id
		WHERE a.id = $1
		  AND n.deleted_at IS NULL
	`, parsedID).Scan(
		&att.ID,
		&att.NoteID,
		&att.OwnerID,
		&att.Filename,
		&att.MimeType,
		&att.ByteSize,
		&att.StorageKey,
		&att.CreatedAt,
		&pn.ID,
		&pn.OwnerID,
		&pn.Visibility,
	)
	return att, pn, err
}

// Download streams an attachment from disk if the Member can view the parent Note.
func (h *Handler) Download(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	att, pn, err := h.fetchAttachmentWithNote(r.Context(), r.PathValue("id"))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !canViewNote(pn, member)) {
		httpx.WriteError(w, http.StatusNotFound, "attachment not found")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	diskPath := filepath.Join(h.dataDir, filepath.FromSlash(att.StorageKey))
	file, err := os.Open(diskPath)
	if errors.Is(err, os.ErrNotExist) {
		httpx.WriteError(w, http.StatusNotFound, "attachment file missing")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to open attachment")
		return
	}
	defer file.Close()

	w.Header().Set("Content-Type", att.MimeType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if disp := mime.FormatMediaType("inline", map[string]string{"filename": att.Filename}); disp != "" {
		w.Header().Set("Content-Disposition", disp)
	}
	http.ServeContent(w, r, att.Filename, att.CreatedAt, file)
}

// Delete removes an attachment's metadata row and disk file if the Member can edit the parent Note.
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	att, pn, err := h.fetchAttachmentWithNote(r.Context(), r.PathValue("id"))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !canViewNote(pn, member)) {
		httpx.WriteError(w, http.StatusNotFound, "attachment not found")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	if !canEditNote(pn, member) && member.Role != auth.RoleAdmin {
		httpx.WriteError(w, http.StatusForbidden, "note is read-only")
		return
	}

	if _, err := h.pool.Exec(r.Context(), `DELETE FROM note_attachments WHERE id = $1::uuid`, att.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to delete attachment")
		return
	}

	diskPath := filepath.Join(h.dataDir, filepath.FromSlash(att.StorageKey))
	if err := os.Remove(diskPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to remove attachment file")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": att.ID})
}
