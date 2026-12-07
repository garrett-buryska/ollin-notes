package notes

import (
	"context"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
)

var (
	fencedCodeRe  = regexp.MustCompile("(?s)```.*?```")
	inlineCodeRe  = regexp.MustCompile("`[^`]*`")
	inlineTagRe   = regexp.MustCompile(`(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]*(?:/[a-zA-Z0-9_-]+)*)`)
	wikiLinkRe    = regexp.MustCompile(`\[\[([^\[\]\n]+?)\]\]`)
)

func stripCodeForExtraction(body string) string {
	noFenced := fencedCodeRe.ReplaceAllString(body, " ")
	return inlineCodeRe.ReplaceAllString(noFenced, " ")
}

// ExtractInlineTags returns normalized hierarchical #parent/child tags found in markdown body.
func ExtractInlineTags(body string) []string {
	cleaned := stripCodeForExtraction(body)
	matches := inlineTagRe.FindAllStringSubmatch(cleaned, -1)
	raw := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) > 1 {
			raw = append(raw, m[1])
		}
	}
	return normalizeTags(raw)
}

// ExtractWikiLinks returns deduplicated target note titles from [[Wiki-link]] or [[Title|Alias]] syntax.
func ExtractWikiLinks(body string) []string {
	cleaned := stripCodeForExtraction(body)
	matches := wikiLinkRe.FindAllStringSubmatch(cleaned, -1)
	seen := make(map[string]struct{}, len(matches))
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) < 2 {
			continue
		}
		raw := m[1]
		if pipe := strings.IndexByte(raw, '|'); pipe >= 0 {
			raw = raw[:pipe]
		}
		target := strings.TrimSpace(raw)
		if target == "" {
			continue
		}
		key := strings.ToLower(target)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, target)
	}
	return out
}

func mergeTagsForSave(existingTags []string, existingBody string, inputTags []string, nextBody string) []string {
	var base []string
	if inputTags != nil {
		base = normalizeTags(inputTags)
	} else {
		prevInline := make(map[string]struct{})
		for _, t := range ExtractInlineTags(existingBody) {
			prevInline[t] = struct{}{}
		}
		for _, t := range existingTags {
			if _, wasInline := prevInline[t]; !wasInline {
				base = append(base, t)
			}
		}
	}
	inline := ExtractInlineTags(nextBody)
	combined := make([]string, 0, len(base)+len(inline))
	combined = append(combined, base...)
	combined = append(combined, inline...)
	return normalizeTags(combined)
}

func (h *Handler) resolveDanglingLinksToNote(ctx context.Context, targetID, targetTitle, actorID string) {
	if strings.TrimSpace(targetTitle) == "" {
		return
	}
	_, _ = h.pool.Exec(ctx, `
		UPDATE note_links nl
		SET target_note_id = $1::uuid
		FROM notes src
		WHERE nl.source_note_id = src.id
		  AND nl.target_note_id IS NULL
		  AND LOWER(nl.target_title) = LOWER($2)
		  AND src.deleted_at IS NULL
		  AND (
		      src.owner_id = $3
		      OR EXISTS (
		          SELECT 1 FROM notes tgt
		          WHERE tgt.id = $1::uuid
		            AND tgt.visibility IN ('household_view', 'household_edit')
		      )
		  )
	`, targetID, targetTitle, actorID)
}

// SyncLinksForNote extracts [[wiki-links]] from body, updates note_links, and resolves dangling links.
func (h *Handler) SyncLinksForNote(ctx context.Context, sourceID, sourceTitle, body string, member auth.Member) error {
	return h.syncNoteLinks(ctx, sourceID, sourceTitle, body, member)
}

func (h *Handler) syncNoteLinks(ctx context.Context, sourceID, sourceTitle, body string, member auth.Member) error {
	if _, err := h.pool.Exec(ctx, `DELETE FROM note_links WHERE source_note_id = $1::uuid`, sourceID); err != nil {
		return err
	}

	targets := ExtractWikiLinks(body)
	for _, targetTitle := range targets {
		var targetID *string
		var resolved string
		err := h.pool.QueryRow(ctx, `
			SELECT id::text
			FROM notes
			WHERE deleted_at IS NULL
			  AND LOWER(title) = LOWER($1)
			  AND (owner_id = $2 OR visibility IN ('household_view', 'household_edit'))
			ORDER BY (owner_id = $2) DESC, updated_at DESC
			LIMIT 1
		`, targetTitle, member.ID).Scan(&resolved)
		if err == nil && resolved != "" {
			targetID = &resolved
		}

		if _, err := h.pool.Exec(ctx, `
			INSERT INTO note_links (source_note_id, target_note_id, target_title)
			VALUES ($1::uuid, $2::uuid, $3)
		`, sourceID, targetID, targetTitle); err != nil {
			return err
		}
	}

	// Resolve any dangling links in accessible notes that point to this note's title.
	h.resolveDanglingLinksToNote(ctx, sourceID, sourceTitle, member.ID)

	return nil
}

// BacklinkItem represents an accessible Note that references the target Note.
type BacklinkItem struct {
	ID            string     `json:"id"`
	Title         string     `json:"title"`
	Kind          Kind       `json:"kind"`
	Space         Space      `json:"space"`
	Visibility    Visibility `json:"visibility"`
	OwnerUsername string     `json:"owner_username"`
	Snippet       string     `json:"snippet"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

func extractLinkSnippet(body, targetTitle string) string {
	lowerBody := strings.ToLower(body)
	needle := "[[" + strings.ToLower(targetTitle)
	idx := strings.Index(lowerBody, needle)
	if idx < 0 {
		return ""
	}
	start := idx - 40
	if start < 0 {
		start = 0
	}
	end := idx + len(needle) + 60
	if end > len(body) {
		end = len(body)
	}
	snippet := strings.TrimSpace(strings.ReplaceAll(body[start:end], "\n", " "))
	if start > 0 {
		snippet = "…" + snippet
	}
	if end < len(body) {
		snippet += "…"
	}
	return snippet
}

// Backlinks returns all accessible Notes that contain a [[Wiki-link]] to the given Note.
func (h *Handler) Backlinks(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	target, ok := h.fetchAccessibleNote(w, r, member)
	if !ok {
		return
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT DISTINCT ON (src.id)
			src.id::text, src.title, src.kind, src.space, src.visibility,
			src.owner_username, src.body, src.updated_at
		FROM note_links nl
		JOIN notes src ON src.id = nl.source_note_id
		WHERE src.deleted_at IS NULL
		  AND src.id <> $1::uuid
		  AND (src.owner_id = $2 OR src.visibility IN ('household_view', 'household_edit'))
		  AND (
		      nl.target_note_id = $1::uuid
		      OR (nl.target_note_id IS NULL AND LOWER(nl.target_title) = LOWER($3))
		  )
		ORDER BY src.id, src.updated_at DESC
	`, target.ID, member.ID, target.Title)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	backlinks := make([]BacklinkItem, 0)
	for rows.Next() {
		var item BacklinkItem
		var body string
		if err := rows.Scan(
			&item.ID,
			&item.Title,
			&item.Kind,
			&item.Space,
			&item.Visibility,
			&item.OwnerUsername,
			&body,
			&item.UpdatedAt,
		); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		item.Snippet = extractLinkSnippet(body, target.Title)
		backlinks = append(backlinks, item)
	}
	if err := rows.Err(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"backlinks": backlinks})
}

// GraphNode represents a Note node in the knowledge graph.
type GraphNode struct {
	ID         string     `json:"id"`
	Title      string     `json:"title"`
	Kind       Kind       `json:"kind"`
	Space      Space      `json:"space"`
	Visibility Visibility `json:"visibility"`
	Tags       []string   `json:"tags"`
	LinkCount  int        `json:"link_count"`
}

// GraphEdge represents a directed [[Wiki-link]] edge between two accessible Notes.
type GraphEdge struct {
	Source string `json:"source"`
	Target string `json:"target"`
}

// Graph returns accessible Notes and permission-safe Wiki-link edges for Graph View.
func (h *Handler) Graph(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	tagFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("tag")))
	spaceFilter := strings.TrimSpace(r.URL.Query().Get("space"))
	if spaceFilter != "" {
		if _, valid := parseSpace(spaceFilter); !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid space")
			return
		}
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT id::text, title, kind, space, visibility, tags
		FROM notes
		WHERE deleted_at IS NULL
		  AND (owner_id = $1 OR visibility IN ('household_view', 'household_edit'))
		  AND ($2 = '' OR space = $2)
		  AND ($3 = '' OR EXISTS (
		      SELECT 1 FROM unnest(tags) AS t
		      WHERE t = $3 OR LEFT(t, LENGTH($3) + 1) = $3 || '/'
		  ))
		ORDER BY updated_at DESC
	`, member.ID, spaceFilter, tagFilter)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	nodes := make([]GraphNode, 0)
	nodeIndex := make(map[string]int)
	for rows.Next() {
		var n GraphNode
		if err := rows.Scan(&n.ID, &n.Title, &n.Kind, &n.Space, &n.Visibility, &n.Tags); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		if n.Tags == nil {
			n.Tags = []string{}
		}
		nodeIndex[n.ID] = len(nodes)
		nodes = append(nodes, n)
	}
	if err := rows.Err(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	edgeRows, err := h.pool.Query(r.Context(), `
		SELECT DISTINCT nl.source_note_id::text, nl.target_note_id::text
		FROM note_links nl
		JOIN notes src ON src.id = nl.source_note_id
		JOIN notes tgt ON tgt.id = nl.target_note_id
		WHERE nl.target_note_id IS NOT NULL
		  AND nl.source_note_id <> nl.target_note_id
		  AND src.deleted_at IS NULL
		  AND tgt.deleted_at IS NULL
		  AND (src.owner_id = $1 OR src.visibility IN ('household_view', 'household_edit'))
		  AND (tgt.owner_id = $1 OR tgt.visibility IN ('household_view', 'household_edit'))
	`, member.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer edgeRows.Close()

	edges := make([]GraphEdge, 0)
	for edgeRows.Next() {
		var e GraphEdge
		if err := edgeRows.Scan(&e.Source, &e.Target); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "database error")
			return
		}
		srcIdx, okSrc := nodeIndex[e.Source]
		tgtIdx, okTgt := nodeIndex[e.Target]
		if okSrc && okTgt {
			nodes[srcIdx].LinkCount++
			nodes[tgtIdx].LinkCount++
			edges = append(edges, e)
		}
	}
	if err := edgeRows.Err(); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"nodes": nodes,
		"edges": edges,
	})
}
