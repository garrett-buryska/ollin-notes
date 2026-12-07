package server_test

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type importResponse struct {
	Notes []struct {
		ID               string   `json:"id"`
		Title            string   `json:"title"`
		Body             string   `json:"body"`
		Space            string   `json:"space"`
		ParentNotebookID string   `json:"parent_notebook_id"`
		Tags             []string `json:"tags"`
	} `json:"notes"`
	Notebooks []struct {
		ID       string `json:"id"`
		Name     string `json:"name"`
		ParentID string `json:"parent_id"`
		Space    string `json:"space"`
	} `json:"notebooks"`
	AttachmentsCount int `json:"attachments_count"`
}

func postImportMultipart(t *testing.T, h http.Handler, headers map[string]string, fields map[string]string, filename string, payload []byte) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		if err := mw.WriteField(k, v); err != nil {
			t.Fatalf("write field %s: %v", k, err)
		}
	}
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("create form file: %v", err)
	}
	if _, err := fw.Write(payload); err != nil {
		t.Fatalf("write payload: %v", err)
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("close multipart: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, "/api/import", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func buildTestZip(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, data := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %s: %v", name, err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatalf("zip write %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	return buf.Bytes()
}

func readZipEntries(t *testing.T, raw []byte) map[string][]byte {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("read zip: %v", err)
	}
	out := make(map[string][]byte, len(zr.File))
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			t.Fatalf("open zip entry %s: %v", f.Name, err)
		}
		data, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			t.Fatalf("read zip entry %s: %v", f.Name, err)
		}
		out[f.Name] = data
	}
	return out
}

func portabilityMemberHeaders(id, username, role string) map[string]string {
	return map[string]string{
		"X-Ollin-Member-ID": id,
		"X-Ollin-Username": username,
		"X-Ollin-Role":     role,
	}
}

func TestMarkdownImportAndExportRoundTrip(t *testing.T) {
	h, _ := setupAttachmentTestEnv(t)
	alice := portabilityMemberHeaders("00000000-0000-0000-0000-000000000001", "alice", "member")

	mdInput := strings.Join([]string{
		"---",
		"title: Reading List",
		"tags:",
		"  - books",
		"  - reading/2026",
		"status: active",
		"---",
		"# Must Read",
		"",
		"See [[Design Spec]] and #roadmap.",
	}, "\n")

	rec := postImportMultipart(t, h, alice, map[string]string{"space": "private"}, "reading.md", []byte(mdInput))
	if rec.Code != http.StatusCreated {
		t.Fatalf("import .md: expected 201, got %d: %s", rec.Code, rec.Body.String())
	}

	var imp importResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &imp); err != nil {
		t.Fatalf("decode import response: %v", err)
	}
	if len(imp.Notes) != 1 {
		t.Fatalf("expected 1 imported note, got %d", len(imp.Notes))
	}
	note := imp.Notes[0]
	if note.Title != "Reading List" {
		t.Fatalf("expected title 'Reading List', got %q", note.Title)
	}
	if !strings.Contains(note.Body, "**status**: active") {
		t.Fatalf("expected extra frontmatter property preserved in body, got %q", note.Body)
	}
	for _, expectedTag := range []string{"books", "reading/2026", "roadmap"} {
		found := false
		for _, tag := range note.Tags {
			if tag == expectedTag {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("expected tag %q in %v", expectedTag, note.Tags)
		}
	}

	// Export .md
	mdRec := doReq(t, h, http.MethodGet, "/api/notes/"+note.ID+"/export?format=md", alice, "")
	if mdRec.Code != http.StatusOK {
		t.Fatalf("export .md: expected 200, got %d", mdRec.Code)
	}
	if ct := mdRec.Header().Get("Content-Type"); !strings.Contains(ct, "text/markdown") {
		t.Fatalf("expected text/markdown Content-Type, got %q", ct)
	}
	exportedMD := mdRec.Body.String()
	if !strings.Contains(exportedMD, `title: "Reading List"`) || !strings.Contains(exportedMD, "reading/2026") || !strings.Contains(exportedMD, "[[Design Spec]]") {
		t.Fatalf("unexpected exported markdown: %s", exportedMD)
	}

	// Export .html
	htmlRec := doReq(t, h, http.MethodGet, "/api/notes/"+note.ID+"/export?format=html", alice, "")
	if htmlRec.Code != http.StatusOK {
		t.Fatalf("export .html: expected 200, got %d", htmlRec.Code)
	}
	if ct := htmlRec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
		t.Fatalf("expected text/html Content-Type, got %q", ct)
	}
	exportedHTML := htmlRec.Body.String()
	if !strings.Contains(exportedHTML, "<!DOCTYPE html>") || !strings.Contains(exportedHTML, "Reading List") || !strings.Contains(exportedHTML, "#reading/2026") {
		t.Fatalf("unexpected exported html: %s", exportedHTML)
	}
}

func TestObsidianZipImportAndNotebookExportRoundTrip(t *testing.T) {
	h, dataDir := setupAttachmentTestEnv(t)
	alice := portabilityMemberHeaders("00000000-0000-0000-0000-000000000001", "alice", "member")
	pngBytes := []byte("\x89PNG\r\n\x1a\nfake-png-content")

	vaultZip := buildTestZip(t, map[string][]byte{
		"Projects/Alpha/Overview.md": []byte("---\ntags: [project/alpha]\n---\nSee [[Beta]] and ![[diagram.png]]\n"),
		"Projects/Beta.md":           []byte("# Beta\n\nSecond note.\n"),
		"Projects/Alpha/assets/diagram.png": pngBytes,
		".obsidian/workspace.json":          []byte(`{}`),
	})

	rec := postImportMultipart(t, h, alice, map[string]string{"space": "private"}, "vault.zip", vaultZip)
	if rec.Code != http.StatusCreated {
		t.Fatalf("import .zip: expected 201, got %d: %s", rec.Code, rec.Body.String())
	}

	var imp importResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &imp); err != nil {
		t.Fatalf("decode import response: %v", err)
	}
	if len(imp.Notes) != 2 {
		t.Fatalf("expected 2 notes (ignoring .obsidian), got %d", len(imp.Notes))
	}
	if imp.AttachmentsCount != 1 {
		t.Fatalf("expected 1 attachment, got %d", imp.AttachmentsCount)
	}
	if len(imp.Notebooks) < 2 {
		t.Fatalf("expected nested notebooks (Projects, Alpha), got %+v", imp.Notebooks)
	}

	var overviewID, betaID, projectsNBID string
	for _, nb := range imp.Notebooks {
		if nb.Name == "Projects" && nb.ParentID == "" {
			projectsNBID = nb.ID
		}
	}
	if projectsNBID == "" {
		t.Fatalf("expected root Projects notebook in %+v", imp.Notebooks)
	}

	var overviewBody string
	for _, n := range imp.Notes {
		if n.Title == "Overview" {
			overviewID = n.ID
			overviewBody = n.Body
		}
		if n.Title == "Beta" {
			betaID = n.ID
		}
	}
	if overviewID == "" || betaID == "" {
		t.Fatalf("missing Overview or Beta in %+v", imp.Notes)
	}
	if !strings.Contains(overviewBody, ":::media[image|diagram.png|image/png](/api/attachments/") {
		t.Fatalf("expected rewritten media link in Overview body, got %q", overviewBody)
	}

	// Verify attachment is stored on disk and downloadable.
	attStart := strings.Index(overviewBody, "/api/attachments/")
	attURL := overviewBody[attStart:]
	attURL = attURL[:strings.IndexByte(attURL, ')')]
	dlRec := doReq(t, h, http.MethodGet, attURL, alice, "")
	if dlRec.Code != http.StatusOK {
		t.Fatalf("download imported attachment %s: expected 200, got %d", attURL, dlRec.Code)
	}
	if !bytes.Equal(dlRec.Body.Bytes(), pngBytes) {
		t.Fatalf("downloaded attachment bytes mismatch")
	}
	attID := strings.TrimPrefix(attURL, "/api/attachments/")
	if _, err := os.Stat(filepath.Join(dataDir, overviewID, attID)); err != nil {
		t.Fatalf("expected attachment on disk: %v", err)
	}

	// Verify wiki-link backlink from Overview -> Beta resolved.
	blRec := doReq(t, h, http.MethodGet, "/api/notes/"+betaID+"/backlinks", alice, "")
	if blRec.Code != http.StatusOK {
		t.Fatalf("backlinks: expected 200, got %d", blRec.Code)
	}
	if !strings.Contains(blRec.Body.String(), overviewID) {
		t.Fatalf("expected Overview in Beta backlinks, got %s", blRec.Body.String())
	}

	// Export single Note as .zip
	noteZipRec := doReq(t, h, http.MethodGet, "/api/notes/"+overviewID+"/export?format=zip", alice, "")
	if noteZipRec.Code != http.StatusOK {
		t.Fatalf("export note .zip: expected 200, got %d", noteZipRec.Code)
	}
	noteEntries := readZipEntries(t, noteZipRec.Body.Bytes())
	if !bytes.Equal(noteEntries["attachments/diagram.png"], pngBytes) {
		t.Fatalf("expected attachments/diagram.png in note zip export, got keys %v", noteEntries)
	}
	if !strings.Contains(string(noteEntries["Overview.md"]), "(attachments/diagram.png)") {
		t.Fatalf("expected rewritten relative attachment path in Overview.md: %s", string(noteEntries["Overview.md"]))
	}

	// Export Notebook as .zip
	nbZipRec := doReq(t, h, http.MethodGet, "/api/notebooks/"+projectsNBID+"/export?format=zip", alice, "")
	if nbZipRec.Code != http.StatusOK {
		t.Fatalf("export notebook .zip: expected 200, got %d", nbZipRec.Code)
	}
	nbEntries := readZipEntries(t, nbZipRec.Body.Bytes())
	if _, ok := nbEntries["Projects/Alpha/Overview.md"]; !ok {
		t.Fatalf("expected Projects/Alpha/Overview.md in notebook zip, got %v", nbEntries)
	}
	if _, ok := nbEntries["Projects/Beta.md"]; !ok {
		t.Fatalf("expected Projects/Beta.md in notebook zip, got %v", nbEntries)
	}
	if !bytes.Equal(nbEntries["Projects/Alpha/attachments/diagram.png"], pngBytes) {
		t.Fatalf("expected Projects/Alpha/attachments/diagram.png in notebook zip")
	}

	// Export Notebook as .html
	nbHTMLRec := doReq(t, h, http.MethodGet, "/api/notebooks/"+projectsNBID+"/export?format=html", alice, "")
	if nbHTMLRec.Code != http.StatusOK {
		t.Fatalf("export notebook .html: expected 200, got %d", nbHTMLRec.Code)
	}
	if !strings.Contains(nbHTMLRec.Body.String(), "Overview") || !strings.Contains(nbHTMLRec.Body.String(), "Beta") {
		t.Fatalf("expected both notes in notebook HTML export")
	}
}

func TestPortabilityPermissionsAndValidation(t *testing.T) {
	h, _ := setupAttachmentTestEnv(t)
	alice := portabilityMemberHeaders("00000000-0000-0000-0000-000000000001", "alice", "member")
	bob := portabilityMemberHeaders("00000000-0000-0000-0000-000000000002", "bob", "member")

	// Alice imports a private note.
	rec := postImportMultipart(t, h, alice, map[string]string{"space": "private"}, "secret.md", []byte("# Secret\nPrivate body"))
	if rec.Code != http.StatusCreated {
		t.Fatalf("alice import: expected 201, got %d", rec.Code)
	}
	var imp importResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &imp)
	secretNoteID := imp.Notes[0].ID

	// Bob cannot export Alice's private note.
	for _, format := range []string{"md", "zip", "html"} {
		expRec := doReq(t, h, http.MethodGet, "/api/notes/"+secretNoteID+"/export?format="+format, bob, "")
		if expRec.Code != http.StatusNotFound {
			t.Fatalf("bob export private note (%s): expected 404, got %d", format, expRec.Code)
		}
	}

	// Alice imports a private vault with a notebook, then Bob cannot export it or import into it.
	nbZip := buildTestZip(t, map[string][]byte{
		"PrivateNB/Page.md": []byte("# Page\nBody"),
	})
	nbImpRec := postImportMultipart(t, h, alice, map[string]string{"space": "private"}, "nb.zip", nbZip)
	if nbImpRec.Code != http.StatusCreated {
		t.Fatalf("alice import nb: expected 201, got %d", nbImpRec.Code)
	}
	var nbImp importResponse
	_ = json.Unmarshal(nbImpRec.Body.Bytes(), &nbImp)
	privateNBID := nbImp.Notebooks[0].ID

	for _, format := range []string{"zip", "html"} {
		nbExpRec := doReq(t, h, http.MethodGet, "/api/notebooks/"+privateNBID+"/export?format="+format, bob, "")
		if nbExpRec.Code != http.StatusNotFound {
			t.Fatalf("bob export private notebook (%s): expected 404, got %d", format, nbExpRec.Code)
		}
	}
	bobIntoAliceNB := postImportMultipart(t, h, bob, map[string]string{"space": "private", "parent_notebook_id": privateNBID}, "x.md", []byte("# X"))
	if bobIntoAliceNB.Code != http.StatusNotFound {
		t.Fatalf("bob import into alice private notebook: expected 404, got %d", bobIntoAliceNB.Code)
	}

	// Reject unsupported file extension.
	badExtRec := postImportMultipart(t, h, alice, map[string]string{"space": "private"}, "notes.txt", []byte("hello"))
	if badExtRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for .txt import, got %d", badExtRec.Code)
	}

	// Reject path traversal in .zip.
	evilZip := buildTestZip(t, map[string][]byte{
		"../escape.md": []byte("# Escape"),
	})
	evilRec := postImportMultipart(t, h, alice, map[string]string{"space": "private"}, "evil.zip", evilZip)
	if evilRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for zip path traversal, got %d", evilRec.Code)
	}
}
