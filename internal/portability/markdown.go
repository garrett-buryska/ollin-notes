package portability

import (
	"fmt"
	"html"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/notes"
)

// Frontmatter holds parsed YAML frontmatter fields from an imported Markdown file.
type Frontmatter struct {
	Title      string
	Tags       []string
	Properties []FrontmatterProp
}

// FrontmatterProp preserves an extra YAML frontmatter key-value property.
type FrontmatterProp struct {
	Key   string
	Value string
}

func unquoteYAML(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 2 {
		if (s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'') {
			return s[1 : len(s)-1]
		}
	}
	return s
}

func parseTagListInline(raw string) []string {
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "[") && strings.HasSuffix(raw, "]") {
		raw = raw[1 : len(raw)-1]
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		clean := strings.TrimPrefix(unquoteYAML(p), "#")
		clean = strings.TrimSpace(clean)
		if clean != "" {
			out = append(out, clean)
		}
	}
	return out
}

// parseFrontmatter extracts optional YAML frontmatter from the start of a Markdown document.
func parseFrontmatter(raw string) (Frontmatter, string) {
	normalized := strings.ReplaceAll(raw, "\r\n", "\n")
	if !strings.HasPrefix(normalized, "---\n") && normalized != "---" {
		return Frontmatter{}, normalized
	}

	rest := normalized[4:]
	endIdx := strings.Index(rest, "\n---")
	if endIdx < 0 {
		return Frontmatter{}, normalized
	}

	yamlBlock := rest[:endIdx]
	after := rest[endIdx+4:]
	after = strings.TrimPrefix(after, "\n")

	var fm Frontmatter
	lines := strings.Split(yamlBlock, "\n")
	var currentListKey string
	var currentList []string

	flushList := func() {
		if currentListKey == "" {
			return
		}
		if currentListKey == "tags" {
			fm.Tags = append(fm.Tags, currentList...)
		} else if len(currentList) > 0 {
			fm.Properties = append(fm.Properties, FrontmatterProp{
				Key:   currentListKey,
				Value: strings.Join(currentList, ", "),
			})
		}
		currentListKey = ""
		currentList = nil
	}

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		if strings.HasPrefix(trimmed, "- ") && currentListKey != "" {
			item := strings.TrimPrefix(unquoteYAML(strings.TrimPrefix(trimmed, "- ")), "#")
			item = strings.TrimSpace(item)
			if item != "" {
				currentList = append(currentList, item)
			}
			continue
		}

		flushList()

		colon := strings.IndexByte(line, ':')
		if colon <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:colon])
		val := strings.TrimSpace(line[colon+1:])
		lowerKey := strings.ToLower(key)

		if val == "" {
			currentListKey = lowerKey
			currentList = nil
			continue
		}

		switch lowerKey {
		case "title":
			fm.Title = unquoteYAML(val)
		case "tags", "tag":
			fm.Tags = append(fm.Tags, parseTagListInline(val)...)
		case "space", "visibility", "created_at", "updated_at":
			// Internal Ollin export metadata; skip adding as extra property.
		default:
			cleanVal := unquoteYAML(val)
			if strings.HasPrefix(val, "[") && strings.HasSuffix(val, "]") {
				cleanVal = strings.Join(parseTagListInline(val), ", ")
			}
			if cleanVal != "" {
				fm.Properties = append(fm.Properties, FrontmatterProp{
					Key:   key,
					Value: cleanVal,
				})
			}
		}
	}
	flushList()

	fm.Tags = notes.NormalizeTags(fm.Tags)
	return fm, after
}

func appendPropertiesBlock(props []FrontmatterProp, body string) string {
	if len(props) == 0 {
		return body
	}
	var sb strings.Builder
	sb.WriteString("> [!info] Properties\n")
	for _, p := range props {
		sb.WriteString(fmt.Sprintf("> - **%s**: %s\n", p.Key, p.Value))
	}
	trimmed := strings.TrimLeft(body, "\n")
	if trimmed != "" {
		sb.WriteString("\n")
		sb.WriteString(trimmed)
	}
	return sb.String()
}

func yamlQuote(s string) string {
	escaped := strings.ReplaceAll(s, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, `"`, `\"`)
	return `"` + escaped + `"`
}

// formatMarkdownExport serializes a Note with YAML frontmatter for .md export.
func formatMarkdownExport(n notes.Note, body string) string {
	var sb strings.Builder
	sb.WriteString("---\n")
	sb.WriteString("title: " + yamlQuote(n.Title) + "\n")
	if len(n.Tags) > 0 {
		sb.WriteString("tags:\n")
		for _, t := range n.Tags {
			sb.WriteString("  - " + yamlQuote(t) + "\n")
		}
	}
	sb.WriteString("space: " + string(n.Space) + "\n")
	sb.WriteString("visibility: " + string(n.Visibility) + "\n")
	if !n.CreatedAt.IsZero() {
		sb.WriteString("created_at: " + n.CreatedAt.UTC().Format(time.RFC3339) + "\n")
	}
	if !n.UpdatedAt.IsZero() {
		sb.WriteString("updated_at: " + n.UpdatedAt.UTC().Format(time.RFC3339) + "\n")
	}
	sb.WriteString("---\n\n")
	sb.WriteString(body)
	if !strings.HasSuffix(body, "\n") {
		sb.WriteString("\n")
	}
	return sb.String()
}

func sanitizeSlug(name string) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return "note"
	}
	var sb strings.Builder
	for _, r := range trimmed {
		switch r {
		case '/', '\\', ':', '*', '?', '"', '<', '>', '|':
			sb.WriteByte('-')
		default:
			sb.WriteRune(r)
		}
	}
	out := strings.Trim(sb.String(), ". ")
	if out == "" {
		return "note"
	}
	return out
}

func titleFromFilename(filename string) string {
	base := filepath.Base(filename)
	ext := filepath.Ext(base)
	title := strings.TrimSuffix(base, ext)
	title = strings.TrimSpace(title)
	if title == "" {
		return "Imported Note"
	}
	return title
}

type htmlNoteItem struct {
	Title string
	Tags  []string
	Body  string
}

var (
	htmlInlineCodeRe = regexp.MustCompile("`([^`]+)`")
	htmlBoldRe       = regexp.MustCompile(`\*\*([^*]+)\*\*`)
	htmlItalicRe     = regexp.MustCompile(`\*([^*]+)\*`)
	htmlWikiLinkRe   = regexp.MustCompile(`\[\[([^\[\]\n]+?)\]\]`)
	htmlMediaRe      = regexp.MustCompile(`^:::media\[([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\(([^)]+)\)$`)
	htmlImgRe        = regexp.MustCompile(`^!\[([^\]]*)\]\(([^)]+)\)$`)
	htmlLinkRe       = regexp.MustCompile(`\[([^\]]+)\]\(([^)]+)\)`)
)

func renderInlineHTML(text string) string {
	// Extract markdown links before escaping/emphasis so URLs containing * or _ are preserved.
	var linkPlaceholders []string
	withPlaceholders := htmlLinkRe.ReplaceAllStringFunc(text, func(m string) string {
		sub := htmlLinkRe.FindStringSubmatch(m)
		if len(sub) != 3 {
			return m
		}
		label := html.EscapeString(sub[1])
		href := strings.TrimSpace(sub[2])
		if strings.HasPrefix(strings.ToLower(href), "javascript:") || strings.HasPrefix(strings.ToLower(href), "vbscript:") {
			return label
		}
		token := fmt.Sprintf("\x00LINK%d\x00", len(linkPlaceholders))
		linkPlaceholders = append(linkPlaceholders, `<a href="`+html.EscapeString(href)+`">`+label+`</a>`)
		return token
	})

	escaped := html.EscapeString(withPlaceholders)
	escaped = htmlInlineCodeRe.ReplaceAllString(escaped, "<code>$1</code>")
	escaped = htmlBoldRe.ReplaceAllString(escaped, "<strong>$1</strong>")
	escaped = htmlItalicRe.ReplaceAllString(escaped, "<em>$1</em>")
	escaped = htmlWikiLinkRe.ReplaceAllStringFunc(escaped, func(m string) string {
		inner := m[2 : len(m)-2]
		label := inner
		if pipe := strings.IndexByte(inner, '|'); pipe >= 0 {
			label = inner[pipe+1:]
		}
		return `<span class="wiki-link">[[` + label + `]]</span>`
	})
	for i, rendered := range linkPlaceholders {
		escaped = strings.ReplaceAll(escaped, fmt.Sprintf("\x00LINK%d\x00", i), rendered)
	}
	return escaped
}

func renderMarkdownToHTMLBody(md string) string {
	lines := strings.Split(strings.ReplaceAll(md, "\r\n", "\n"), "\n")
	var sb strings.Builder
	inCode := false
	inUL := false
	inOL := false

	closeLists := func() {
		if inUL {
			sb.WriteString("</ul>\n")
			inUL = false
		}
		if inOL {
			sb.WriteString("</ol>\n")
			inOL = false
		}
	}

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "```") {
			closeLists()
			if !inCode {
				inCode = true
				sb.WriteString("<pre><code>")
			} else {
				inCode = false
				sb.WriteString("</code></pre>\n")
			}
			continue
		}
		if inCode {
			sb.WriteString(html.EscapeString(line) + "\n")
			continue
		}
		if trimmed == "" {
			closeLists()
			continue
		}

		if m := htmlMediaRe.FindStringSubmatch(trimmed); len(m) == 5 {
			closeLists()
			kind, name, _, src := m[1], html.EscapeString(m[2]), m[3], html.EscapeString(m[4])
			switch kind {
			case "image":
				sb.WriteString(`<figure><img src="` + src + `" alt="` + name + `" /><figcaption>` + name + `</figcaption></figure>` + "\n")
			case "audio":
				sb.WriteString(`<figure><audio controls src="` + src + `"></audio><figcaption>` + name + `</figcaption></figure>` + "\n")
			case "video":
				sb.WriteString(`<figure><video controls src="` + src + `"></video><figcaption>` + name + `</figcaption></figure>` + "\n")
			default:
				sb.WriteString(`<p><a href="` + src + `">` + name + `</a></p>` + "\n")
			}
			continue
		}

		if m := htmlImgRe.FindStringSubmatch(trimmed); len(m) == 3 {
			closeLists()
			sb.WriteString(`<figure><img src="` + html.EscapeString(m[2]) + `" alt="` + html.EscapeString(m[1]) + `" /></figure>` + "\n")
			continue
		}

		if strings.HasPrefix(trimmed, "### ") {
			closeLists()
			sb.WriteString("<h3>" + renderInlineHTML(trimmed[4:]) + "</h3>\n")
			continue
		}
		if strings.HasPrefix(trimmed, "## ") {
			closeLists()
			sb.WriteString("<h2>" + renderInlineHTML(trimmed[3:]) + "</h2>\n")
			continue
		}
		if strings.HasPrefix(trimmed, "# ") {
			closeLists()
			sb.WriteString("<h1>" + renderInlineHTML(trimmed[2:]) + "</h1>\n")
			continue
		}
		if strings.HasPrefix(trimmed, "> ") {
			closeLists()
			sb.WriteString("<blockquote>" + renderInlineHTML(trimmed[2:]) + "</blockquote>\n")
			continue
		}
		if strings.HasPrefix(trimmed, "- [x] ") || strings.HasPrefix(trimmed, "- [X] ") {
			if inOL {
				sb.WriteString("</ol>\n")
				inOL = false
			}
			if !inUL {
				sb.WriteString(`<ul class="task-list">` + "\n")
				inUL = true
			}
			sb.WriteString(`<li><input type="checkbox" checked disabled /> ` + renderInlineHTML(trimmed[6:]) + "</li>\n")
			continue
		}
		if strings.HasPrefix(trimmed, "- [ ] ") {
			if inOL {
				sb.WriteString("</ol>\n")
				inOL = false
			}
			if !inUL {
				sb.WriteString(`<ul class="task-list">` + "\n")
				inUL = true
			}
			sb.WriteString(`<li><input type="checkbox" disabled /> ` + renderInlineHTML(trimmed[6:]) + "</li>\n")
			continue
		}
		if strings.HasPrefix(trimmed, "- ") || strings.HasPrefix(trimmed, "* ") {
			if inOL {
				sb.WriteString("</ol>\n")
				inOL = false
			}
			if !inUL {
				sb.WriteString("<ul>\n")
				inUL = true
			}
			sb.WriteString("<li>" + renderInlineHTML(trimmed[2:]) + "</li>\n")
			continue
		}
		if len(trimmed) >= 3 && trimmed[0] >= '0' && trimmed[0] <= '9' && strings.HasPrefix(trimmed[1:], ". ") {
			if inUL {
				sb.WriteString("</ul>\n")
				inUL = false
			}
			if !inOL {
				sb.WriteString("<ol>\n")
				inOL = true
			}
			sb.WriteString("<li>" + renderInlineHTML(trimmed[3:]) + "</li>\n")
			continue
		}

		closeLists()
		sb.WriteString("<p>" + renderInlineHTML(trimmed) + "</p>\n")
	}

	closeLists()
	if inCode {
		sb.WriteString("</code></pre>\n")
	}
	return sb.String()
}

// renderStandaloneHTML produces a self-contained styled HTML document for Note or Notebook export.
func renderStandaloneHTML(docTitle string, items []htmlNoteItem) string {
	var sb strings.Builder
	sb.WriteString("<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\" />\n")
	sb.WriteString("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n")
	sb.WriteString("<title>" + html.EscapeString(docTitle) + "</title>\n")
	sb.WriteString(`<style>
:root { color-scheme: light; }
body { font-family: Georgia, "Times New Roman", serif; line-height: 1.65; max-width: 760px; margin: 3rem auto; padding: 0 1.5rem; color: #1c1917; background: #fafaf9; }
h1, h2, h3 { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0c0a09; margin-top: 1.6em; }
.note-article { background: #ffffff; border: 1px solid #e7e5e4; border-radius: 10px; padding: 2rem; margin-bottom: 2rem; }
.tags { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.5rem 0 1.25rem; }
.tag { font-family: monospace; font-size: 0.8rem; background: #f5f5f4; border: 1px solid #d6d3d1; border-radius: 999px; padding: 0.15rem 0.6rem; color: #44403c; }
.wiki-link { color: #9a3412; font-weight: 500; }
pre { background: #1c1917; color: #fafaf9; padding: 1rem; border-radius: 8px; overflow-x: auto; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
blockquote { border-left: 3px solid #d6d3d1; margin: 1rem 0; padding: 0.25rem 1rem; color: #57534e; }
figure { margin: 1.25rem 0; }
img, video { max-width: 100%; border-radius: 8px; }
ul.task-list { list-style: none; padding-left: 0.5rem; }
@media print { body { background: #ffffff; margin: 0; } .note-article { border: none; padding: 0; page-break-after: always; } }
</style>
</head>
<body>
`)
	if len(items) > 1 {
		sb.WriteString("<h1>" + html.EscapeString(docTitle) + "</h1>\n<nav><ul>\n")
		for i, item := range items {
			sb.WriteString(fmt.Sprintf(`<li><a href="#note-%d">%s</a></li>`+"\n", i+1, html.EscapeString(item.Title)))
		}
		sb.WriteString("</ul></nav>\n")
	}

	for i, item := range items {
		sb.WriteString(fmt.Sprintf(`<article class="note-article" id="note-%d">`+"\n", i+1))
		sb.WriteString("<h1>" + html.EscapeString(item.Title) + "</h1>\n")
		if len(item.Tags) > 0 {
			sb.WriteString(`<div class="tags">`)
			for _, t := range item.Tags {
				sb.WriteString(`<span class="tag">#` + html.EscapeString(t) + `</span>`)
			}
			sb.WriteString("</div>\n")
		}
		sb.WriteString(renderMarkdownToHTMLBody(item.Body))
		sb.WriteString("</article>\n")
	}
	sb.WriteString("</body>\n</html>\n")
	return sb.String()
}
