package portability

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/garrett-buryska/ollin-notes/internal/notes"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const maxImportBytes = 100 << 20 // 100 MiB

// Handler serves HTTP endpoints for importing and exporting Notes and Notebooks.
type Handler struct {
	pool         *pgxpool.Pool
	notesHandler *notes.Handler
	dataDir      string
}

// NewHandler creates a portability Handler.
func NewHandler(pool *pgxpool.Pool, notesHandler *notes.Handler, dataDir string) *Handler {
	cleanDir := strings.TrimSpace(dataDir)
	if cleanDir == "" {
		cleanDir = "./data"
	}
	return &Handler{
		pool:         pool,
		notesHandler: notesHandler,
		dataDir:      filepath.Clean(cleanDir),
	}
}

type zipAsset struct {
	ZipPath  string
	Basename string
	Data     []byte
}

type storedAttachment struct {
	ID         string
	NoteID     string
	Filename   string
	MimeType   string
	ByteSize   int64
	StorageKey string
}

var (
	obsidianEmbedRe = regexp.MustCompile(`!\[\[([^\[\]\n]+?)\]\]`)
	mdAssetRe       = regexp.MustCompile(`(!?)\[([^\]]*)\]\(([^)\s]+)\)`)
	ollinMediaRe    = regexp.MustCompile(`:::media\[([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\(([^)]+)\)`)
)

func classifyAssetKind(mimeType string) string {
	lower := strings.ToLower(mimeType)
	switch {
	case strings.HasPrefix(lower, "image/"):
		return "image"
	case strings.HasPrefix(lower, "video/"):
		return "video"
	case strings.HasPrefix(lower, "audio/"):
		return "audio"
	case lower == "application/pdf":
		return "pdf"
	default:
		return "file"
	}
}

func detectMimeType(filename string, data []byte) string {
	if ext := filepath.Ext(filename); ext != "" {
		if byExt := mime.TypeByExtension(ext); byExt != "" {
			if idx := strings.IndexByte(byExt, ';'); idx >= 0 {
				byExt = strings.TrimSpace(byExt[:idx])
			}
			if byExt != "" {
				return byExt
			}
		}
	}
	if len(data) > 0 {
		detected := http.DetectContentType(data)
		if idx := strings.IndexByte(detected, ';'); idx >= 0 {
			detected = strings.TrimSpace(detected[:idx])
		}
		if detected != "" {
			return detected
		}
	}
	return "application/octet-stream"
}

func (h *Handler) diskPath(storageKey string) string {
	return filepath.Join(h.dataDir, filepath.FromSlash(storageKey))
}

func (h *Handler) storeAttachment(ctx context.Context, noteID, ownerID, filename string, data []byte) (storedAttachment, error) {
	safeName := filepath.Base(strings.TrimSpace(filename))
	if safeName == "" || safeName == "." || safeName == "/" {
		safeName = "attachment"
	}
	attID := uuid.NewString()
	storageKey := path.Join(noteID, attID)
	diskPath := h.diskPath(storageKey)

	if err := os.MkdirAll(filepath.Dir(diskPath), 0o755); err != nil {
		return storedAttachment{}, err
	}
	if err := os.WriteFile(diskPath, data, 0o644); err != nil {
		return storedAttachment{}, err
	}

	mimeType := detectMimeType(safeName, data)
	_, err := h.pool.Exec(ctx, `
		INSERT INTO note_attachments (id, note_id, owner_id, filename, mime_type, byte_size, storage_key)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7)
	`, attID, noteID, ownerID, safeName, mimeType, int64(len(data)), storageKey)
	if err != nil {
		_ = os.Remove(diskPath)
		return storedAttachment{}, err
	}

	return storedAttachment{
		ID:         attID,
		NoteID:     noteID,
		Filename:   safeName,
		MimeType:   mimeType,
		ByteSize:   int64(len(data)),
		StorageKey: storageKey,
	}, nil
}

func (h *Handler) createNotebookRecord(ctx context.Context, member auth.Member, space notes.Space, parentID, name string) (notes.Notebook, error) {
	var pID any
	if parentID != "" {
		pID = parentID
	}
	var nb notes.Notebook
	var parentOut string
	err := h.pool.QueryRow(ctx, `
		INSERT INTO notebooks (owner_id, owner_username, space, parent_id, name, sort_order)
		VALUES ($1::uuid, $2, $3, $4::uuid, $5, 0)
		RETURNING id::text, owner_id::text, owner_username, space, COALESCE(parent_id::text, ''), name, sort_order, created_at, updated_at
	`, member.ID, member.Username, string(space), pID, name).Scan(
		&nb.ID,
		&nb.OwnerID,
		&nb.OwnerUsername,
		&nb.Space,
		&parentOut,
		&nb.Name,
		&nb.SortOrder,
		&nb.CreatedAt,
		&nb.UpdatedAt,
	)
	nb.ParentID = parentOut
	return nb, err
}

func (h *Handler) createNoteRecord(ctx context.Context, member auth.Member, space notes.Space, parentNotebookID, title, body string, tags []string) (notes.Note, error) {
	vis := notes.VisibilityPrivate
	if space == notes.SpaceHousehold {
		vis = notes.VisibilityHouseholdEdit
	}
	var nbParam any
	if parentNotebookID != "" {
		nbParam = parentNotebookID
	}
	if tags == nil {
		tags = []string{}
	}

	var n notes.Note
	err := h.pool.QueryRow(ctx, `
		INSERT INTO notes (
			owner_id, owner_username, last_edited_by, last_edited_by_username,
			title, body, kind, space, parent_notebook_id, visibility, tags
		)
		VALUES ($1::uuid, $2, $1::uuid, $2, $3, $4, 'document', $5, $6::uuid, $7, $8)
		RETURNING id::text, owner_id::text, owner_username, COALESCE(last_edited_by::text, ''), COALESCE(last_edited_by_username, ''),
			title, body, kind, space, COALESCE(parent_notebook_id::text, ''), COALESCE(parent_database_id::text, ''),
			is_pinned, is_template, deleted_at, visibility, tags, created_at, updated_at
	`, member.ID, member.Username, title, body, string(space), nbParam, string(vis), tags).Scan(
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
	return n, err
}

func isIgnoredZipPath(p string) bool {
	if p == "" || strings.HasPrefix(p, "__MACOSX/") || strings.Contains(p, "/__MACOSX/") {
		return true
	}
	parts := strings.Split(p, "/")
	for _, seg := range parts {
		if seg == ".obsidian" || seg == ".DS_Store" || seg == ".git" || seg == ".trash" {
			return true
		}
		if strings.HasPrefix(seg, ".") && seg != "." {
			return true
		}
	}
	return false
}

func hasPathTraversal(p string) bool {
	if strings.HasPrefix(p, "/") || strings.HasPrefix(p, `\`) {
		return true
	}
	for _, seg := range strings.Split(strings.ReplaceAll(p, `\`, "/"), "/") {
		if seg == ".." {
			return true
		}
	}
	return false
}

func normalizeObsidianWikiLinks(body string) string {
	// Normalize [[folder/Note.md|Alias]] -> [[Note|Alias]] and [[Note.md]] -> [[Note]]
	// without touching ![[...]] embeds.
	return obsidianWikiLinkNormalize(body)
}

var wikiLinkStripRe = regexp.MustCompile(`(!?)\[\[([^\[\]\n]+?)\]\]`)

func obsidianWikiLinkNormalize(body string) string {
	return wikiLinkStripRe.ReplaceAllStringFunc(body, func(match string) string {
		if strings.HasPrefix(match, "!") {
			return match
		}
		inner := match[2 : len(match)-2]
		target := inner
		alias := ""
		if pipe := strings.IndexByte(inner, '|'); pipe >= 0 {
			target = inner[:pipe]
			alias = inner[pipe:]
		}
		target = strings.TrimSpace(target)
		if strings.HasSuffix(strings.ToLower(target), ".md") {
			target = target[:len(target)-3]
		}
		if slash := strings.LastIndexByte(target, '/'); slash >= 0 {
			target = target[slash+1:]
		}
		return "[[" + target + alias + "]]"
	})
}

func resolveZipAsset(ref, noteDir string, byPath map[string]*zipAsset, byBase map[string]*zipAsset) *zipAsset {
	cleanRef := strings.TrimSpace(ref)
	cleanRef = strings.TrimPrefix(cleanRef, "./")
	cleanRef = strings.ReplaceAll(cleanRef, `\`, "/")
	if idx := strings.IndexByte(cleanRef, '|'); idx >= 0 {
		cleanRef = strings.TrimSpace(cleanRef[:idx])
	}
	if cleanRef == "" {
		return nil
	}
	if noteDir != "" {
		joined := path.Clean(path.Join(noteDir, cleanRef))
		if a, ok := byPath[joined]; ok {
			return a
		}
	}
	if a, ok := byPath[path.Clean(cleanRef)]; ok {
		return a
	}
	if a, ok := byBase[strings.ToLower(path.Base(cleanRef))]; ok {
		return a
	}
	return nil
}

func formatAttachmentMarkdown(att storedAttachment) string {
	kind := classifyAssetKind(att.MimeType)
	url := "/api/attachments/" + att.ID
	if kind == "file" {
		return fmt.Sprintf("[%s](%s)", att.Filename, url)
	}
	return fmt.Sprintf(":::media[%s|%s|%s](%s)", kind, att.Filename, att.MimeType, url)
}

// Import handles POST /api/import for single .md files or Obsidian/Ollin .zip archives.
func (h *Handler) Import(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxImportBytes)
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "import exceeds 100 MiB limit")
			return
		}
		httpx.WriteError(w, http.StatusBadRequest, "invalid multipart upload")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}

	spaceRaw := strings.TrimSpace(r.FormValue("space"))
	space := notes.SpacePrivate
	if spaceRaw != "" {
		parsed, valid := notes.ParseSpace(spaceRaw)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid space")
			return
		}
		space = parsed
	}

	parentNotebookID := strings.TrimSpace(r.FormValue("parent_notebook_id"))
	if parentNotebookID != "" {
		parsedNB, err := uuid.Parse(parentNotebookID)
		if err != nil {
			httpx.WriteError(w, http.StatusBadRequest, "invalid parent_notebook_id")
			return
		}
		var nbOwner, nbSpace string
		err = h.pool.QueryRow(r.Context(), `
			SELECT owner_id::text, space
			FROM notebooks
			WHERE id = $1 AND deleted_at IS NULL
		`, parsedNB).Scan(&nbOwner, &nbSpace)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && nbSpace == string(notes.SpacePrivate) && nbOwner != member.ID) {
			httpx.WriteError(w, http.StatusNotFound, "parent notebook not found")
			return
		}
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		if nbSpace != string(space) {
			httpx.WriteError(w, http.StatusBadRequest, "parent notebook space mismatch")
			return
		}
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "file is required")
		return
	}
	defer file.Close()

	rawBytes, err := io.ReadAll(file)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to read upload")
		return
	}

	ext := strings.ToLower(filepath.Ext(header.Filename))
	switch ext {
	case ".md", ".markdown":
		note, err := h.importSingleMarkdown(r.Context(), member, space, parentNotebookID, header.Filename, string(rawBytes))
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to import markdown")
			return
		}
		httpx.WriteJSON(w, http.StatusCreated, map[string]any{
			"notes":             []notes.Note{note},
			"notebooks":         []notes.Notebook{},
			"attachments_count": 0,
		})
	case ".zip":
		importedNotes, importedNotebooks, attCount, status, msg := h.importZipArchive(r.Context(), member, space, parentNotebookID, rawBytes)
		if status != 0 {
			httpx.WriteError(w, status, msg)
			return
		}
		httpx.WriteJSON(w, http.StatusCreated, map[string]any{
			"notes":             importedNotes,
			"notebooks":         importedNotebooks,
			"attachments_count": attCount,
		})
	default:
		httpx.WriteError(w, http.StatusBadRequest, "unsupported file type; expected .md or .zip")
	}
}

func (h *Handler) importSingleMarkdown(ctx context.Context, member auth.Member, space notes.Space, parentNotebookID, filename, raw string) (notes.Note, error) {
	fm, body := parseFrontmatter(raw)
	title := fm.Title
	if title == "" {
		title = titleFromFilename(filename)
	}
	body = appendPropertiesBlock(fm.Properties, body)
	body = normalizeObsidianWikiLinks(body)

	inlineTags := notes.ExtractInlineTags(body)
	tags := notes.NormalizeTags(append(fm.Tags, inlineTags...))

	note, err := h.createNoteRecord(ctx, member, space, parentNotebookID, title, body, tags)
	if err != nil {
		return notes.Note{}, err
	}
	_ = h.notesHandler.SyncLinksForNote(ctx, note.ID, note.Title, note.Body, member)
	return note, nil
}

func (h *Handler) importZipArchive(ctx context.Context, member auth.Member, space notes.Space, rootNotebookID string, rawBytes []byte) ([]notes.Note, []notes.Notebook, int, int, string) {
	zr, err := zip.NewReader(bytes.NewReader(rawBytes), int64(len(rawBytes)))
	if err != nil {
		return nil, nil, 0, http.StatusBadRequest, "invalid zip archive"
	}

	type mdEntry struct {
		zipPath string
		content string
	}

	var mdEntries []mdEntry
	assetsByPath := make(map[string]*zipAsset)
	assetsByBase := make(map[string]*zipAsset)

	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		if hasPathTraversal(f.Name) {
			return nil, nil, 0, http.StatusBadRequest, "zip archive contains unsafe path"
		}
		cleanPath := path.Clean(strings.ReplaceAll(f.Name, `\`, "/"))
		if isIgnoredZipPath(cleanPath) {
			continue
		}

		rc, err := f.Open()
		if err != nil {
			return nil, nil, 0, http.StatusBadRequest, "failed to read zip entry"
		}
		data, readErr := io.ReadAll(io.LimitReader(rc, 50<<20))
		_ = rc.Close()
		if readErr != nil {
			return nil, nil, 0, http.StatusBadRequest, "failed to read zip entry"
		}

		ext := strings.ToLower(path.Ext(cleanPath))
		if ext == ".md" || ext == ".markdown" {
			mdEntries = append(mdEntries, mdEntry{zipPath: cleanPath, content: string(data)})
		} else {
			asset := &zipAsset{
				ZipPath:  cleanPath,
				Basename: path.Base(cleanPath),
				Data:     data,
			}
			assetsByPath[cleanPath] = asset
			lowerBase := strings.ToLower(asset.Basename)
			if _, exists := assetsByBase[lowerBase]; !exists {
				assetsByBase[lowerBase] = asset
			}
		}
	}

	notebookMap := make(map[string]notes.Notebook)
	var createdNotebooks []notes.Notebook

	ensureNotebookPath := func(dirPath string) (string, error) {
		if dirPath == "" || dirPath == "." {
			return rootNotebookID, nil
		}
		parts := strings.Split(dirPath, "/")
		currParent := rootNotebookID
		currPath := ""
		for _, seg := range parts {
			if seg == "" || seg == "." {
				continue
			}
			if currPath == "" {
				currPath = seg
			} else {
				currPath = currPath + "/" + seg
			}
			if existing, ok := notebookMap[currPath]; ok {
				currParent = existing.ID
				continue
			}
			nb, err := h.createNotebookRecord(ctx, member, space, currParent, seg)
			if err != nil {
				return "", err
			}
			notebookMap[currPath] = nb
			createdNotebooks = append(createdNotebooks, nb)
			currParent = nb.ID
		}
		return currParent, nil
	}

	createdNotes := make([]notes.Note, 0, len(mdEntries))
	attachmentsCount := 0

	for _, entry := range mdEntries {
		dirPath := path.Dir(entry.zipPath)
		if dirPath == "." {
			dirPath = ""
		}
		nbDir := dirPath
		// Don't create a standalone "attachments" or "assets" notebook if an empty folder existed;
		// only folders that actually contain .md files become Notebooks.
		targetNBID, err := ensureNotebookPath(nbDir)
		if err != nil {
			return nil, nil, 0, http.StatusInternalServerError, "failed to create notebook"
		}

		fm, body := parseFrontmatter(entry.content)
		title := fm.Title
		if title == "" {
			title = titleFromFilename(entry.zipPath)
		}
		body = appendPropertiesBlock(fm.Properties, body)
		body = normalizeObsidianWikiLinks(body)
		inlineTags := notes.ExtractInlineTags(body)
		tags := notes.NormalizeTags(append(fm.Tags, inlineTags...))

		note, err := h.createNoteRecord(ctx, member, space, targetNBID, title, body, tags)
		if err != nil {
			return nil, nil, 0, http.StatusInternalServerError, "failed to create imported note"
		}

		uploadedForNote := make(map[string]storedAttachment)
		uploadOnce := func(asset *zipAsset) (storedAttachment, bool) {
			if att, ok := uploadedForNote[asset.ZipPath]; ok {
				return att, true
			}
			att, err := h.storeAttachment(ctx, note.ID, member.ID, asset.Basename, asset.Data)
			if err != nil {
				return storedAttachment{}, false
			}
			uploadedForNote[asset.ZipPath] = att
			attachmentsCount++
			return att, true
		}

		rewritten := obsidianEmbedRe.ReplaceAllStringFunc(note.Body, func(match string) string {
			sub := obsidianEmbedRe.FindStringSubmatch(match)
			if len(sub) < 2 {
				return match
			}
			asset := resolveZipAsset(sub[1], dirPath, assetsByPath, assetsByBase)
			if asset == nil {
				return match
			}
			att, ok := uploadOnce(asset)
			if !ok {
				return match
			}
			return formatAttachmentMarkdown(att)
		})

		rewritten = ollinMediaRe.ReplaceAllStringFunc(rewritten, func(match string) string {
			sub := ollinMediaRe.FindStringSubmatch(match)
			if len(sub) < 5 {
				return match
			}
			asset := resolveZipAsset(sub[4], dirPath, assetsByPath, assetsByBase)
			if asset == nil {
				return match
			}
			att, ok := uploadOnce(asset)
			if !ok {
				return match
			}
			return formatAttachmentMarkdown(att)
		})

		rewritten = mdAssetRe.ReplaceAllStringFunc(rewritten, func(match string) string {
			sub := mdAssetRe.FindStringSubmatch(match)
			if len(sub) < 4 {
				return match
			}
			href := sub[3]
			if strings.HasPrefix(href, "http://") || strings.HasPrefix(href, "https://") || strings.HasPrefix(href, "mailto:") || strings.HasPrefix(href, "/api/attachments/") {
				return match
			}
			asset := resolveZipAsset(href, dirPath, assetsByPath, assetsByBase)
			if asset == nil {
				return match
			}
			att, ok := uploadOnce(asset)
			if !ok {
				return match
			}
			return formatAttachmentMarkdown(att)
		})

		if rewritten != note.Body {
			note.Body = rewritten
			_, _ = h.pool.Exec(ctx, `UPDATE notes SET body = $1 WHERE id = $2::uuid`, note.Body, note.ID)
		}

		createdNotes = append(createdNotes, note)
	}

	// Sync wiki-links after all notes exist so cross-note references resolve cleanly.
	for _, n := range createdNotes {
		_ = h.notesHandler.SyncLinksForNote(ctx, n.ID, n.Title, n.Body, member)
	}

	if createdNotebooks == nil {
		createdNotebooks = []notes.Notebook{}
	}
	return createdNotes, createdNotebooks, attachmentsCount, 0, ""
}

func (h *Handler) fetchNoteForExport(ctx context.Context, noteID string, member auth.Member) (notes.Note, int, string) {
	parsedID, err := uuid.Parse(noteID)
	if err != nil {
		return notes.Note{}, http.StatusNotFound, "note not found"
	}
	var n notes.Note
	err = h.pool.QueryRow(ctx, `
		SELECT id::text, owner_id::text, owner_username, COALESCE(last_edited_by::text, ''), COALESCE(last_edited_by_username, ''),
			title, body, kind, space, COALESCE(parent_notebook_id::text, ''), COALESCE(parent_database_id::text, ''),
			is_pinned, is_template, deleted_at, visibility, tags, created_at, updated_at
		FROM notes
		WHERE id = $1 AND deleted_at IS NULL
	`, parsedID).Scan(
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
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && n.OwnerID != member.ID && n.Visibility == notes.VisibilityPrivate) {
		return notes.Note{}, http.StatusNotFound, "note not found"
	}
	if err != nil {
		return notes.Note{}, http.StatusInternalServerError, "database error"
	}
	return n, 0, ""
}

func (h *Handler) fetchNoteAttachments(ctx context.Context, noteID string) ([]storedAttachment, error) {
	rows, err := h.pool.Query(ctx, `
		SELECT id::text, note_id::text, filename, mime_type, byte_size, storage_key
		FROM note_attachments
		WHERE note_id = $1::uuid
		ORDER BY created_at ASC
	`, noteID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []storedAttachment
	for rows.Next() {
		var a storedAttachment
		if err := rows.Scan(&a.ID, &a.NoteID, &a.Filename, &a.MimeType, &a.ByteSize, &a.StorageKey); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func rewriteBodyForZip(body string, atts []storedAttachment, relPrefix string) string {
	out := body
	for _, a := range atts {
		apiURL := "/api/attachments/" + a.ID
		relPath := path.Join(relPrefix, a.Filename)
		out = strings.ReplaceAll(out, apiURL, relPath)
	}
	return out
}

func (h *Handler) rewriteBodyForHTML(body string, atts []storedAttachment) string {
	out := body
	for _, a := range atts {
		if !strings.HasPrefix(strings.ToLower(a.MimeType), "image/") || a.ByteSize > 5<<20 {
			continue
		}
		raw, err := os.ReadFile(h.diskPath(a.StorageKey))
		if err != nil {
			continue
		}
		dataURI := "data:" + a.MimeType + ";base64," + base64.StdEncoding.EncodeToString(raw)
		out = strings.ReplaceAll(out, "/api/attachments/"+a.ID, dataURI)
	}
	return out
}

// ExportNote handles GET /api/notes/{id}/export?format=md|zip|html.
func (h *Handler) ExportNote(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	note, status, msg := h.fetchNoteForExport(r.Context(), r.PathValue("id"), member)
	if status != 0 {
		httpx.WriteError(w, status, msg)
		return
	}

	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "md"
	}

	atts, err := h.fetchNoteAttachments(r.Context(), note.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load attachments")
		return
	}

	slug := sanitizeSlug(note.Title)

	switch format {
	case "md":
		content := formatMarkdownExport(note, note.Body)
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.md"`, slug))
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, content)
	case "html":
		body := h.rewriteBodyForHTML(note.Body, atts)
		doc := renderStandaloneHTML(note.Title, []htmlNoteItem{{
			Title: note.Title,
			Tags:  note.Tags,
			Body:  body,
		}})
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.html"`, slug))
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, doc)
	case "zip":
		var buf bytes.Buffer
		zw := zip.NewWriter(&buf)
		rewrittenBody := rewriteBodyForZip(note.Body, atts, "attachments")
		mdContent := formatMarkdownExport(note, rewrittenBody)

		mw, err := zw.Create(slug + ".md")
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to build zip")
			return
		}
		if _, err := io.WriteString(mw, mdContent); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to write zip")
			return
		}

		for _, a := range atts {
			raw, err := os.ReadFile(h.diskPath(a.StorageKey))
			if err != nil {
				continue
			}
			aw, err := zw.Create(path.Join("attachments", a.Filename))
			if err != nil {
				httpx.WriteError(w, http.StatusInternalServerError, "failed to add attachment to zip")
				return
			}
			if _, err := aw.Write(raw); err != nil {
				httpx.WriteError(w, http.StatusInternalServerError, "failed to write attachment to zip")
				return
			}
		}

		if err := zw.Close(); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to finalize zip")
			return
		}
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.zip"`, slug))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buf.Bytes())
	default:
		httpx.WriteError(w, http.StatusBadRequest, "unsupported export format; expected md, zip, or html")
	}
}

// ExportNotebook handles GET /api/notebooks/{id}/export?format=zip|html.
func (h *Handler) ExportNotebook(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	nbID := r.PathValue("id")
	parsedNB, err := uuid.Parse(nbID)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "notebook not found")
		return
	}

	var rootNB notes.Notebook
	var parentOut string
	err = h.pool.QueryRow(r.Context(), `
		SELECT id::text, owner_id::text, owner_username, space, COALESCE(parent_id::text, ''), name, sort_order, created_at, updated_at
		FROM notebooks
		WHERE id = $1 AND deleted_at IS NULL
	`, parsedNB).Scan(
		&rootNB.ID,
		&rootNB.OwnerID,
		&rootNB.OwnerUsername,
		&rootNB.Space,
		&parentOut,
		&rootNB.Name,
		&rootNB.SortOrder,
		&rootNB.CreatedAt,
		&rootNB.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && rootNB.Space == notes.SpacePrivate && rootNB.OwnerID != member.ID) {
		httpx.WriteError(w, http.StatusNotFound, "notebook not found")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	rootNB.ParentID = parentOut

	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "zip"
	}
	if format != "zip" && format != "html" {
		httpx.WriteError(w, http.StatusBadRequest, "unsupported notebook export format; expected zip or html")
		return
	}

	// Load all accessible non-deleted notebooks in the same space to build subtree paths.
	nbRows, err := h.pool.Query(r.Context(), `
		SELECT id::text, COALESCE(parent_id::text, ''), name
		FROM notebooks
		WHERE deleted_at IS NULL
		  AND space = $1
		  AND (space = 'household' OR owner_id = $2::uuid)
	`, string(rootNB.Space), member.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer nbRows.Close()

	childrenByParent := make(map[string][]struct {
		id   string
		name string
	})
	for nbRows.Next() {
		var id, parentID, name string
		if err := nbRows.Scan(&id, &parentID, &name); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		childrenByParent[parentID] = append(childrenByParent[parentID], struct {
			id   string
			name string
		}{id: id, name: name})
	}

	notebookPaths := make(map[string]string)
	var nbIDs []string
	var walk func(id, currPath string)
	walk = func(id, currPath string) {
		notebookPaths[id] = currPath
		nbIDs = append(nbIDs, id)
		for _, child := range childrenByParent[id] {
			walk(child.id, path.Join(currPath, sanitizeSlug(child.name)))
		}
	}
	walk(rootNB.ID, sanitizeSlug(rootNB.Name))

	// Fetch all accessible notes inside those notebooks.
	noteRows, err := h.pool.Query(r.Context(), `
		SELECT id::text, owner_id::text, owner_username, COALESCE(last_edited_by::text, ''), COALESCE(last_edited_by_username, ''),
			title, body, kind, space, COALESCE(parent_notebook_id::text, ''), COALESCE(parent_database_id::text, ''),
			is_pinned, is_template, deleted_at, visibility, tags, created_at, updated_at
		FROM notes
		WHERE deleted_at IS NULL
		  AND parent_notebook_id::text = ANY($1)
		  AND (owner_id = $2::uuid OR visibility IN ('household_view', 'household_edit'))
		ORDER BY created_at ASC
	`, nbIDs, member.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer noteRows.Close()

	var exportNotes []notes.Note
	for noteRows.Next() {
		var n notes.Note
		if err := noteRows.Scan(
			&n.ID, &n.OwnerID, &n.OwnerUsername, &n.LastEditedBy, &n.LastEditedByUsername,
			&n.Title, &n.Body, &n.Kind, &n.Space, &n.ParentNotebookID, &n.ParentDatabaseID,
			&n.IsPinned, &n.IsTemplate, &n.DeletedAt, &n.Visibility, &n.Tags, &n.CreatedAt, &n.UpdatedAt,
		); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		exportNotes = append(exportNotes, n)
	}

	rootSlug := sanitizeSlug(rootNB.Name)

	if format == "html" {
		items := make([]htmlNoteItem, 0, len(exportNotes))
		for _, n := range exportNotes {
			atts, _ := h.fetchNoteAttachments(r.Context(), n.ID)
			items = append(items, htmlNoteItem{
				Title: n.Title,
				Tags:  n.Tags,
				Body:  h.rewriteBodyForHTML(n.Body, atts),
			})
		}
		doc := renderStandaloneHTML(rootNB.Name, items)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.html"`, rootSlug))
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, doc)
		return
	}

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	usedFiles := make(map[string]int)

	for _, n := range exportNotes {
		nbDir := notebookPaths[n.ParentNotebookID]
		if nbDir == "" {
			nbDir = rootSlug
		}
		atts, _ := h.fetchNoteAttachments(r.Context(), n.ID)
		rewritten := rewriteBodyForZip(n.Body, atts, "attachments")
		mdContent := formatMarkdownExport(n, rewritten)

		noteSlug := sanitizeSlug(n.Title)
		relMD := path.Join(nbDir, noteSlug+".md")
		if count := usedFiles[relMD]; count > 0 {
			relMD = path.Join(nbDir, fmt.Sprintf("%s-%d.md", noteSlug, count+1))
		}
		usedFiles[relMD]++

		mw, err := zw.Create(relMD)
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to build zip")
			return
		}
		if _, err := io.WriteString(mw, mdContent); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to write zip")
			return
		}

		for _, a := range atts {
			raw, err := os.ReadFile(h.diskPath(a.StorageKey))
			if err != nil {
				continue
			}
			attZipPath := path.Join(nbDir, "attachments", a.Filename)
			if _, exists := usedFiles[attZipPath]; exists {
				continue
			}
			usedFiles[attZipPath] = 1
			aw, err := zw.Create(attZipPath)
			if err != nil {
				httpx.WriteError(w, http.StatusInternalServerError, "failed to write attachment to zip")
				return
			}
			if _, err := aw.Write(raw); err != nil {
				httpx.WriteError(w, http.StatusInternalServerError, "failed to write attachment to zip")
				return
			}
		}
	}

	// Ensure even an empty notebook produces a valid zip with a directory entry.
	if len(exportNotes) == 0 {
		_, _ = zw.Create(rootSlug + "/")
	}

	if err := zw.Close(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to finalize zip")
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.zip"`, rootSlug))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

// Unused time import guard if needed
var _ = time.RFC3339
