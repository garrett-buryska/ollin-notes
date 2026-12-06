package server_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/garrett-buryska/ollin-notes/internal/core"
	"github.com/garrett-buryska/ollin-notes/internal/db"
	"github.com/garrett-buryska/ollin-notes/internal/server"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	aliceID = "11111111-1111-1111-1111-111111111111"
	bobID   = "22222222-2222-2222-2222-222222222222"
	adminID = "33333333-3333-3333-3333-333333333333"
)

type recordedAudit struct {
	ActorID       string         `json:"actor_id"`
	ActorUsername string         `json:"actor_username"`
	Category      string         `json:"category"`
	Action        string         `json:"action"`
	TargetType    string         `json:"target_type"`
	TargetID      string         `json:"target_id"`
	TargetLabel   string         `json:"target_label"`
	Visibility    string         `json:"visibility"`
	Metadata      map[string]any `json:"metadata"`
}

type fakeCore struct {
	server *httptest.Server
	token  string

	mu     sync.Mutex
	audits []recordedAudit
}

func newFakeCore(t *testing.T, token string) *fakeCore {
	t.Helper()
	fc := &fakeCore{token: token}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/internal/members", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+fc.token {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"members": []core.Member{
				{ID: adminID, Username: "admin", Role: "admin"},
				{ID: aliceID, Username: "alice", Role: "member"},
				{ID: bobID, Username: "bob", Role: "member"},
			},
		})
	})
	mux.HandleFunc("POST /api/internal/audit", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+fc.token {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		var entry recordedAudit
		if err := json.NewDecoder(r.Body).Decode(&entry); err != nil {
			http.Error(w, `{"error":"bad json"}`, http.StatusBadRequest)
			return
		}
		fc.mu.Lock()
		fc.audits = append(fc.audits, entry)
		fc.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{"recorded": true})
	})
	fc.server = httptest.NewServer(mux)
	t.Cleanup(fc.server.Close)
	return fc
}

func (fc *fakeCore) auditEntries() []recordedAudit {
	fc.mu.Lock()
	defer fc.mu.Unlock()
	out := make([]recordedAudit, len(fc.audits))
	copy(out, fc.audits)
	return out
}

func setupTestEnv(t *testing.T) (*pgxpool.Pool, *fakeCore, http.Handler) {
	t.Helper()
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		t.Skip("TEST_DATABASE_URL is not set; skipping database-backed test")
	}

	ctx := context.Background()
	pool, err := db.Open(ctx, dbURL)
	if err != nil {
		t.Fatalf("open test db: %v", err)
	}
	t.Cleanup(pool.Close)

	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate test db: %v", err)
	}
	if _, err := pool.Exec(ctx, `TRUNCATE TABLE notes RESTART IDENTITY CASCADE`); err != nil {
		t.Fatalf("truncate notes: %v", err)
	}

	fc := newFakeCore(t, "test-app-token")
	coreClient := core.NewClient(fc.server.URL, "test-app-token")
	handler := server.New(pool, coreClient)
	return pool, fc, handler
}

func doReq(t *testing.T, h http.Handler, method, path string, headers map[string]string, body string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body != "" {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
	} else {
		req = httptest.NewRequest(method, path, nil)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func aliceHeaders() map[string]string {
	return map[string]string{
		"X-Ollin-Member-ID": aliceID,
		"X-Ollin-Username":  "alice",
		"X-Ollin-Role":      "member",
	}
}

func bobHeaders() map[string]string {
	return map[string]string{
		"X-Ollin-Member-ID": bobID,
		"X-Ollin-Username":  "bob",
		"X-Ollin-Role":      "member",
	}
}

func adminHeaders() map[string]string {
	return map[string]string{
		"X-Ollin-Member-ID": adminID,
		"X-Ollin-Username":  "admin",
		"X-Ollin-Role":      "admin",
	}
}

func TestHealthAndHeaderAuth(t *testing.T) {
	_, _, h := setupTestEnv(t)

	// /healthz does not require Ollin headers.
	healthRec := doReq(t, h, http.MethodGet, "/healthz", nil, "")
	if healthRec.Code != http.StatusOK {
		t.Fatalf("GET /healthz = %d, want 200", healthRec.Code)
	}

	// Missing headers -> 401.
	unauthRec := doReq(t, h, http.MethodGet, "/api/me", nil, "")
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("GET /api/me without headers = %d, want 401", unauthRec.Code)
	}

	// Invalid UUID in X-Ollin-Member-ID -> 401.
	badIDRec := doReq(t, h, http.MethodGet, "/api/me", map[string]string{
		"X-Ollin-Member-ID": "not-a-uuid",
		"X-Ollin-Username":  "alice",
		"X-Ollin-Role":      "member",
	}, "")
	if badIDRec.Code != http.StatusUnauthorized {
		t.Fatalf("GET /api/me with invalid UUID = %d, want 401", badIDRec.Code)
	}

	// Invalid role in X-Ollin-Role -> 401.
	badRoleRec := doReq(t, h, http.MethodGet, "/api/me", map[string]string{
		"X-Ollin-Member-ID": aliceID,
		"X-Ollin-Username":  "alice",
		"X-Ollin-Role":      "superuser",
	}, "")
	if badRoleRec.Code != http.StatusUnauthorized {
		t.Fatalf("GET /api/me with invalid role = %d, want 401", badRoleRec.Code)
	}

	// Valid headers -> 200 with member identity.
	meRec := doReq(t, h, http.MethodGet, "/api/me", aliceHeaders(), "")
	if meRec.Code != http.StatusOK {
		t.Fatalf("GET /api/me = %d, want 200: %s", meRec.Code, meRec.Body.String())
	}
	var mePayload struct {
		Member core.Member `json:"member"`
	}
	if err := json.Unmarshal(meRec.Body.Bytes(), &mePayload); err != nil {
		t.Fatalf("decode /api/me: %v", err)
	}
	if mePayload.Member.ID != aliceID || mePayload.Member.Username != "alice" || mePayload.Member.Role != "member" {
		t.Fatalf("unexpected /api/me payload: %+v", mePayload.Member)
	}

	// /api/members proxies Ollin Core's internal member directory.
	membersRec := doReq(t, h, http.MethodGet, "/api/members", aliceHeaders(), "")
	if membersRec.Code != http.StatusOK {
		t.Fatalf("GET /api/members = %d, want 200: %s", membersRec.Code, membersRec.Body.String())
	}
	var membersPayload struct {
		Members []core.Member `json:"members"`
	}
	if err := json.Unmarshal(membersRec.Body.Bytes(), &membersPayload); err != nil {
		t.Fatalf("decode /api/members: %v", err)
	}
	if len(membersPayload.Members) != 3 {
		t.Fatalf("expected 3 household members, got %d", len(membersPayload.Members))
	}
}

type noteResponse struct {
	Note struct {
		ID                   string   `json:"id"`
		OwnerID              string   `json:"owner_id"`
		OwnerUsername        string   `json:"owner_username"`
		LastEditedBy         string   `json:"last_edited_by"`
		LastEditedByUsername string   `json:"last_edited_by_username"`
		Title                string   `json:"title"`
		Body                 string   `json:"body"`
		Visibility           string   `json:"visibility"`
		Tags                 []string `json:"tags"`
	} `json:"note"`
}

func TestNotesCRUDPermissionsSharingSearchAndAudit(t *testing.T) {
	_, fc, h := setupTestEnv(t)

	// 1. Alice creates a Note (private by default). Private note must NOT emit an audit entry.
	createRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title": "Alice Secret",
		"body": "Private grocery list with sourdough",
		"tags": ["Groceries", "personal", "groceries"]
	}`)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes = %d, want 201: %s", createRec.Code, createRec.Body.String())
	}
	var created noteResponse
	if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode created note: %v", err)
	}
	noteID := created.Note.ID
	if created.Note.Visibility != "private" {
		t.Fatalf("default visibility = %q, want private", created.Note.Visibility)
	}
	if created.Note.OwnerUsername != "alice" {
		t.Fatalf("owner_username = %q, want alice", created.Note.OwnerUsername)
	}
	if len(created.Note.Tags) != 2 || created.Note.Tags[0] != "groceries" || created.Note.Tags[1] != "personal" {
		t.Fatalf("unexpected normalized tags: %v", created.Note.Tags)
	}
	if len(fc.auditEntries()) != 0 {
		t.Fatalf("expected 0 audit entries for private note creation, got %d", len(fc.auditEntries()))
	}

	// 2. Bob cannot see or fetch Alice's private Note.
	bobList := doReq(t, h, http.MethodGet, "/api/notes", bobHeaders(), "")
	if bobList.Code != http.StatusOK || strings.Contains(bobList.Body.String(), noteID) {
		t.Fatalf("bob should not see alice's private note: %d %s", bobList.Code, bobList.Body.String())
	}
	bobGet := doReq(t, h, http.MethodGet, "/api/notes/"+noteID, bobHeaders(), "")
	if bobGet.Code != http.StatusNotFound {
		t.Fatalf("bob GET private note = %d, want 404", bobGet.Code)
	}

	// 3. Alice shares Note as household_view -> emits Audit Entry to Ollin Core.
	shareViewRec := doReq(t, h, http.MethodPatch, "/api/notes/"+noteID+"/visibility", aliceHeaders(), `{"visibility":"household_view"}`)
	if shareViewRec.Code != http.StatusOK {
		t.Fatalf("PATCH visibility = %d, want 200: %s", shareViewRec.Code, shareViewRec.Body.String())
	}
	audits := fc.auditEntries()
	if len(audits) != 1 || audits[0].Action != "note.visibility_changed" || audits[0].Category != "note" || audits[0].Visibility != "household_view" {
		t.Fatalf("expected note.visibility_changed audit entry, got %+v", audits)
	}

	// 4. Bob can view household_view Note, but cannot edit or delete it (403 + security audit entry).
	bobGetShared := doReq(t, h, http.MethodGet, "/api/notes/"+noteID, bobHeaders(), "")
	if bobGetShared.Code != http.StatusOK {
		t.Fatalf("bob GET household_view note = %d, want 200", bobGetShared.Code)
	}
	bobEditDenied := doReq(t, h, http.MethodPut, "/api/notes/"+noteID, bobHeaders(), `{"title":"Hacked","body":"nope"}`)
	if bobEditDenied.Code != http.StatusForbidden {
		t.Fatalf("bob PUT household_view note = %d, want 403", bobEditDenied.Code)
	}
	bobDeleteDenied := doReq(t, h, http.MethodDelete, "/api/notes/"+noteID, bobHeaders(), "")
	if bobDeleteDenied.Code != http.StatusForbidden {
		t.Fatalf("bob DELETE household_view note = %d, want 403", bobDeleteDenied.Code)
	}
	audits = fc.auditEntries()
	if len(audits) < 3 || audits[len(audits)-1].Action != "note.access_denied" {
		t.Fatalf("expected note.access_denied security audit entry, got %+v", audits)
	}

	// 5. Alice upgrades Note to household_edit; Bob can edit body/title, but cannot change visibility or delete.
	shareEditRec := doReq(t, h, http.MethodPatch, "/api/notes/"+noteID+"/visibility", aliceHeaders(), `{"visibility":"household_edit"}`)
	if shareEditRec.Code != http.StatusOK {
		t.Fatalf("PATCH visibility household_edit = %d, want 200", shareEditRec.Code)
	}
	bobEditOK := doReq(t, h, http.MethodPut, "/api/notes/"+noteID, bobHeaders(), `{"title":"Household List","body":"sourdough and milk"}`)
	if bobEditOK.Code != http.StatusOK {
		t.Fatalf("bob PUT household_edit note = %d, want 200: %s", bobEditOK.Code, bobEditOK.Body.String())
	}
	var edited noteResponse
	if err := json.Unmarshal(bobEditOK.Body.Bytes(), &edited); err != nil {
		t.Fatalf("decode edited note: %v", err)
	}
	if edited.Note.LastEditedBy != bobID || edited.Note.LastEditedByUsername != "bob" {
		t.Fatalf("expected last_edited_by bob, got %q (%q)", edited.Note.LastEditedBy, edited.Note.LastEditedByUsername)
	}
	bobVisDenied := doReq(t, h, http.MethodPatch, "/api/notes/"+noteID+"/visibility", bobHeaders(), `{"visibility":"private"}`)
	if bobVisDenied.Code != http.StatusForbidden {
		t.Fatalf("bob PATCH visibility = %d, want 403", bobVisDenied.Code)
	}

	// 6. Full-text search and tag filtering.
	searchHit := doReq(t, h, http.MethodGet, "/api/notes?q=sourdough&tag=groceries", bobHeaders(), "")
	if searchHit.Code != http.StatusOK || !strings.Contains(searchHit.Body.String(), noteID) {
		t.Fatalf("expected search hit for sourdough+groceries, got %d %s", searchHit.Code, searchHit.Body.String())
	}
	searchMiss := doReq(t, h, http.MethodGet, "/api/notes?q=nonexistentterm", bobHeaders(), "")
	if searchMiss.Code != http.StatusOK || strings.Contains(searchMiss.Body.String(), noteID) {
		t.Fatalf("expected search miss, got %d %s", searchMiss.Code, searchMiss.Body.String())
	}

	// 7. Admin can delete household_edit Note, emitting note.deleted audit entry.
	adminDel := doReq(t, h, http.MethodDelete, "/api/notes/"+noteID, adminHeaders(), "")
	if adminDel.Code != http.StatusNoContent {
		t.Fatalf("admin DELETE household_edit note = %d, want 204: %s", adminDel.Code, adminDel.Body.String())
	}
	audits = fc.auditEntries()
	last := audits[len(audits)-1]
	if last.Action != "note.deleted" || last.ActorID != adminID {
		t.Fatalf("expected note.deleted by admin, got %+v", last)
	}
}

func TestManifestAndIcon(t *testing.T) {
	raw, err := os.ReadFile("../../ollin-app.json")
	if err != nil {
		t.Fatalf("read ollin-app.json: %v", err)
	}
	var manifest struct {
		Icon string `json:"icon"`
	}
	if err := json.Unmarshal(raw, &manifest); err != nil {
		t.Fatalf("unmarshal ollin-app.json: %v", err)
	}
	if manifest.Icon != "/icon.svg" {
		t.Fatalf("manifest.Icon = %q, want /icon.svg", manifest.Icon)
	}

	h := server.New(nil, nil)
	rec := doReq(t, h, http.MethodGet, manifest.Icon, nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s status = %d, want 200", manifest.Icon, rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "image/svg+xml") {
		t.Fatalf("GET %s Content-Type = %q, want image/svg+xml", manifest.Icon, ct)
	}
	if !strings.Contains(rec.Body.String(), "<svg") {
		t.Fatalf("GET %s body does not contain <svg", manifest.Icon)
	}
}
