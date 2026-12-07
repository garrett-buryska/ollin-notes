package server_test

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/garrett-buryska/ollin-notes/internal/config"
	"github.com/garrett-buryska/ollin-notes/internal/core"
	"github.com/garrett-buryska/ollin-notes/internal/server"
)

type attachmentResponse struct {
	Attachment struct {
		ID       string `json:"id"`
		NoteID   string `json:"note_id"`
		OwnerID  string `json:"owner_id"`
		Filename string `json:"filename"`
		MimeType string `json:"mime_type"`
		ByteSize int64  `json:"byte_size"`
	} `json:"attachment"`
}

func setupAttachmentTestEnv(t *testing.T) (http.Handler, string) {
	t.Helper()
	pool, _ := setupTestEnv(t)
	dataDir := t.TempDir()
	t.Setenv("DATABASE_URL", os.Getenv("TEST_DATABASE_URL"))
	t.Setenv("OLLIN_NOTES_DATA_DIR", dataDir)
	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("config.Load: %v", err)
	}
	fc := newFakeCore(t, "test-app-token")
	coreClient := core.NewClient(fc.server.URL, "test-app-token")
	return server.New(pool, coreClient, cfg.DataDir), cfg.DataDir
}

func uploadMultipart(
	t *testing.T,
	h http.Handler,
	headers map[string]string,
	noteID string,
	filename string,
	contentType string,
	payload []byte,
) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	if noteID != "" {
		if err := writer.WriteField("note_id", noteID); err != nil {
			t.Fatalf("write note_id field: %v", err)
		}
	}
	if filename != "" {
		partHeader := make(textproto.MIMEHeader)
		partHeader.Set("Content-Disposition", `form-data; name="file"; filename="`+filename+`"`)
		if contentType != "" {
			partHeader.Set("Content-Type", contentType)
		}
		part, err := writer.CreatePart(partHeader)
		if err != nil {
			t.Fatalf("create multipart file part: %v", err)
		}
		if _, err := io.Copy(part, bytes.NewReader(payload)); err != nil {
			t.Fatalf("write multipart payload: %v", err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close multipart writer: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, "/api/attachments", &buf)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func createTestNote(t *testing.T, h http.Handler, headers map[string]string, payload string) string {
	t.Helper()
	rec := doReq(t, h, http.MethodPost, "/api/notes", headers, payload)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create note status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Note struct {
			ID string `json:"id"`
		} `json:"note"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal note: %v", err)
	}
	return resp.Note.ID
}

func TestAttachmentUploadDownloadAndPermissions(t *testing.T) {
	h, dataDir := setupAttachmentTestEnv(t)

	// Unauthenticated upload rejected
	unauthRec := uploadMultipart(t, h, nil, "11111111-1111-1111-1111-111111111111", "a.png", "image/png", []byte("png"))
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated upload status = %d, want 401", unauthRec.Code)
	}

	privateNoteID := createTestNote(t, h, aliceHeaders(), `{"title":"Private Doc","space":"private","visibility":"private"}`)
	householdViewNoteID := createTestNote(t, h, aliceHeaders(), `{"title":"Shared ReadOnly","space":"household","visibility":"household_view"}`)

	pngBytes := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake-png-payload")
	upRec := uploadMultipart(t, h, aliceHeaders(), privateNoteID, "sketch.png", "image/png", pngBytes)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("upload status = %d, want 201, body = %s", upRec.Code, upRec.Body.String())
	}

	var upResp attachmentResponse
	if err := json.Unmarshal(upRec.Body.Bytes(), &upResp); err != nil {
		t.Fatalf("unmarshal upload response: %v", err)
	}
	att := upResp.Attachment
	if att.ID == "" || att.NoteID != privateNoteID || att.OwnerID != aliceID {
		t.Fatalf("unexpected attachment metadata: %+v", att)
	}
	if att.Filename != "sketch.png" || att.MimeType != "image/png" || att.ByteSize != int64(len(pngBytes)) {
		t.Fatalf("unexpected file metadata: %+v", att)
	}

	// Verify binary file was written inside dataDir
	var foundFiles int
	err := filepath.WalkDir(dataDir, func(path string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if !d.IsDir() {
			foundFiles++
			b, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if !bytes.Equal(b, pngBytes) {
				t.Fatalf("disk file %s contents mismatch", path)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walk dataDir: %v", err)
	}
	if foundFiles != 1 {
		t.Fatalf("foundFiles = %d, want 1", foundFiles)
	}

	// Authorized owner download
	dlRec := doReq(t, h, http.MethodGet, "/api/attachments/"+att.ID, aliceHeaders(), "")
	if dlRec.Code != http.StatusOK {
		t.Fatalf("owner download status = %d, want 200", dlRec.Code)
	}
	if ct := dlRec.Header().Get("Content-Type"); ct != "image/png" {
		t.Fatalf("Content-Type = %q, want image/png", ct)
	}
	if cd := dlRec.Header().Get("Content-Disposition"); !strings.Contains(cd, "inline") {
		t.Fatalf("Content-Disposition = %q, want inline", cd)
	}
	if ar := dlRec.Header().Get("Accept-Ranges"); ar != "bytes" {
		t.Fatalf("Accept-Ranges = %q, want bytes", ar)
	}
	if !bytes.Equal(dlRec.Body.Bytes(), pngBytes) {
		t.Fatalf("downloaded bytes mismatch")
	}

	// Range request support (206 Partial Content)
	rangeReq := httptest.NewRequest(http.MethodGet, "/api/attachments/"+att.ID, nil)
	for k, v := range aliceHeaders() {
		rangeReq.Header.Set(k, v)
	}
	rangeReq.Header.Set("Range", "bytes=0-3")
	rangeRec := httptest.NewRecorder()
	h.ServeHTTP(rangeRec, rangeReq)
	if rangeRec.Code != http.StatusPartialContent {
		t.Fatalf("range download status = %d, want 206", rangeRec.Code)
	}
	if !bytes.Equal(rangeRec.Body.Bytes(), pngBytes[:4]) {
		t.Fatalf("range body = %q, want %q", rangeRec.Body.Bytes(), pngBytes[:4])
	}

	// Bob cannot download or upload to Alice's private note
	bobPrivateDl := doReq(t, h, http.MethodGet, "/api/attachments/"+att.ID, bobHeaders(), "")
	if bobPrivateDl.Code != http.StatusNotFound {
		t.Fatalf("bob private download status = %d, want 404", bobPrivateDl.Code)
	}
	bobPrivateUp := uploadMultipart(t, h, bobHeaders(), privateNoteID, "hack.png", "image/png", []byte("x"))
	if bobPrivateUp.Code != http.StatusNotFound {
		t.Fatalf("bob private upload status = %d, want 404", bobPrivateUp.Code)
	}

	// Bob cannot upload to Alice's household_view note (403)
	bobReadOnlyUp := uploadMultipart(t, h, bobHeaders(), householdViewNoteID, "hack.png", "image/png", []byte("x"))
	if bobReadOnlyUp.Code != http.StatusForbidden {
		t.Fatalf("bob household_view upload status = %d, want 403", bobReadOnlyUp.Code)
	}

	// Alice uploads to household_view note; Bob can download it
	sharedUp := uploadMultipart(t, h, aliceHeaders(), householdViewNoteID, "memo.webm", "audio/webm", []byte("webm-audio"))
	if sharedUp.Code != http.StatusCreated {
		t.Fatalf("shared upload status = %d, want 201", sharedUp.Code)
	}
	var sharedResp attachmentResponse
	if err := json.Unmarshal(sharedUp.Body.Bytes(), &sharedResp); err != nil {
		t.Fatalf("unmarshal shared upload: %v", err)
	}
	bobSharedDl := doReq(t, h, http.MethodGet, "/api/attachments/"+sharedResp.Attachment.ID, bobHeaders(), "")
	if bobSharedDl.Code != http.StatusOK {
		t.Fatalf("bob shared download status = %d, want 200", bobSharedDl.Code)
	}
}

func TestAttachmentDeleteAndPermissions(t *testing.T) {
	h, dataDir := setupAttachmentTestEnv(t)

	privateNoteID := createTestNote(t, h, aliceHeaders(), `{"title":"Private","space":"private","visibility":"private"}`)
	viewNoteID := createTestNote(t, h, aliceHeaders(), `{"title":"ViewOnly","space":"household","visibility":"household_view"}`)
	editNoteID := createTestNote(t, h, aliceHeaders(), `{"title":"Editable","space":"household","visibility":"household_edit"}`)

	upload := func(noteID, name string) string {
		rec := uploadMultipart(t, h, aliceHeaders(), noteID, name, "application/pdf", []byte("%PDF-1.4"))
		if rec.Code != http.StatusCreated {
			t.Fatalf("upload %s status = %d", name, rec.Code)
		}
		var resp attachmentResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal upload: %v", err)
		}
		return resp.Attachment.ID
	}

	privAttID := upload(privateNoteID, "secret.pdf")
	viewAttID := upload(viewNoteID, "readonly.pdf")
	editAttID := upload(editNoteID, "shared.pdf")

	// Bob cannot delete private attachment (404) or household_view attachment (403)
	if rec := doReq(t, h, http.MethodDelete, "/api/attachments/"+privAttID, bobHeaders(), ""); rec.Code != http.StatusNotFound {
		t.Fatalf("bob delete private status = %d, want 404", rec.Code)
	}
	if rec := doReq(t, h, http.MethodDelete, "/api/attachments/"+viewAttID, bobHeaders(), ""); rec.Code != http.StatusForbidden {
		t.Fatalf("bob delete household_view status = %d, want 403", rec.Code)
	}

	// Bob can delete attachment on household_edit note
	if rec := doReq(t, h, http.MethodDelete, "/api/attachments/"+editAttID, bobHeaders(), ""); rec.Code != http.StatusOK {
		t.Fatalf("bob delete household_edit status = %d, want 200, body = %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(t, h, http.MethodGet, "/api/attachments/"+editAttID, aliceHeaders(), ""); rec.Code != http.StatusNotFound {
		t.Fatalf("get deleted attachment status = %d, want 404", rec.Code)
	}

	// Alice deletes her private attachment and its file is removed from disk
	if rec := doReq(t, h, http.MethodDelete, "/api/attachments/"+privAttID, aliceHeaders(), ""); rec.Code != http.StatusOK {
		t.Fatalf("alice delete private status = %d, want 200", rec.Code)
	}

	// Only viewAttID's file should remain on disk
	var remaining int
	err := filepath.WalkDir(dataDir, func(_ string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if !d.IsDir() {
			remaining++
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walk dataDir: %v", err)
	}
	if remaining != 1 {
		t.Fatalf("remaining disk files = %d, want 1", remaining)
	}
}
