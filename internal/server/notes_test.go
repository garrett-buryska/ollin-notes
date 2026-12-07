package server_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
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

type fakeCore struct {
	server *httptest.Server
	token  string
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
	fc.server = httptest.NewServer(mux)
	t.Cleanup(fc.server.Close)
	return fc
}

func setupTestEnv(t *testing.T) (*pgxpool.Pool, http.Handler) {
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
	if _, err := pool.Exec(ctx, `TRUNCATE TABLE note_versions, note_attachments, notes, notebooks, appearance_profiles RESTART IDENTITY CASCADE`); err != nil {
		t.Fatalf("truncate tables: %v", err)
	}

	fc := newFakeCore(t, "test-app-token")
	coreClient := core.NewClient(fc.server.URL, "test-app-token")
	handler := server.New(pool, coreClient, t.TempDir())
	return pool, handler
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
	_, h := setupTestEnv(t)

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
		Kind                 string   `json:"kind"`
		Space                string   `json:"space"`
		ParentNotebookID     string   `json:"parent_notebook_id"`
		ParentDatabaseID     string   `json:"parent_database_id"`
		IsPinned             bool     `json:"is_pinned"`
		IsTemplate           bool     `json:"is_template"`
		Visibility           string   `json:"visibility"`
		Tags                 []string `json:"tags"`
	} `json:"note"`
}

func TestNotesCRUDPermissionsSharingAndSearch(t *testing.T) {
	_, h := setupTestEnv(t)

	// 1. Alice creates a Note (private by default).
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

	// 2. Bob cannot see or fetch Alice's private Note.
	bobList := doReq(t, h, http.MethodGet, "/api/notes", bobHeaders(), "")
	if bobList.Code != http.StatusOK || strings.Contains(bobList.Body.String(), noteID) {
		t.Fatalf("bob should not see alice's private note: %d %s", bobList.Code, bobList.Body.String())
	}
	bobGet := doReq(t, h, http.MethodGet, "/api/notes/"+noteID, bobHeaders(), "")
	if bobGet.Code != http.StatusNotFound {
		t.Fatalf("bob GET private note = %d, want 404", bobGet.Code)
	}

	// 3. Alice shares Note as household_view.
	shareViewRec := doReq(t, h, http.MethodPatch, "/api/notes/"+noteID+"/visibility", aliceHeaders(), `{"visibility":"household_view"}`)
	if shareViewRec.Code != http.StatusOK {
		t.Fatalf("PATCH visibility = %d, want 200: %s", shareViewRec.Code, shareViewRec.Body.String())
	}

	// 4. Bob can view household_view Note, but cannot edit or delete it (403).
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

	// 7. Admin can delete household_edit Note.
	adminDel := doReq(t, h, http.MethodDelete, "/api/notes/"+noteID, adminHeaders(), "")
	if adminDel.Code != http.StatusNoContent {
		t.Fatalf("admin DELETE household_edit note = %d, want 204: %s", adminDel.Code, adminDel.Body.String())
	}
}

type notebookResponse struct {
	Notebook struct {
		ID            string `json:"id"`
		OwnerID       string `json:"owner_id"`
		OwnerUsername string `json:"owner_username"`
		Space         string `json:"space"`
		ParentID      string `json:"parent_id"`
		Name          string `json:"name"`
		SortOrder     int    `json:"sort_order"`
	} `json:"notebook"`
}

func TestNotebooksCRUDNestingAndPermissions(t *testing.T) {
	_, h := setupTestEnv(t)

	// 1. Alice creates a Private Notebook and a nested child Notebook.
	createJournal := doReq(t, h, http.MethodPost, "/api/notebooks", aliceHeaders(), `{"name":"Journal","space":"private"}`)
	if createJournal.Code != http.StatusCreated {
		t.Fatalf("POST /api/notebooks = %d, want 201: %s", createJournal.Code, createJournal.Body.String())
	}
	var journal notebookResponse
	if err := json.Unmarshal(createJournal.Body.Bytes(), &journal); err != nil {
		t.Fatalf("decode journal notebook: %v", err)
	}
	if journal.Notebook.Space != "private" || journal.Notebook.Name != "Journal" || journal.Notebook.ParentID != "" {
		t.Fatalf("unexpected journal notebook: %+v", journal.Notebook)
	}

	createNested := doReq(t, h, http.MethodPost, "/api/notebooks", aliceHeaders(), `{"name":"2026","parent_id":"`+journal.Notebook.ID+`"}`)
	if createNested.Code != http.StatusCreated {
		t.Fatalf("POST nested notebook = %d, want 201: %s", createNested.Code, createNested.Body.String())
	}
	var nested notebookResponse
	if err := json.Unmarshal(createNested.Body.Bytes(), &nested); err != nil {
		t.Fatalf("decode nested notebook: %v", err)
	}
	if nested.Notebook.ParentID != journal.Notebook.ID || nested.Notebook.Space != "private" {
		t.Fatalf("unexpected nested notebook: %+v", nested.Notebook)
	}

	// 2. Bob cannot see, nest under, rename, or delete Alice's private Notebook.
	bobList := doReq(t, h, http.MethodGet, "/api/notebooks", bobHeaders(), "")
	if bobList.Code != http.StatusOK || strings.Contains(bobList.Body.String(), journal.Notebook.ID) {
		t.Fatalf("bob should not see alice private notebook: %d %s", bobList.Code, bobList.Body.String())
	}
	bobNestDenied := doReq(t, h, http.MethodPost, "/api/notebooks", bobHeaders(), `{"name":"Hack","space":"private","parent_id":"`+journal.Notebook.ID+`"}`)
	if bobNestDenied.Code != http.StatusNotFound {
		t.Fatalf("bob POST under alice private notebook = %d, want 404", bobNestDenied.Code)
	}
	bobRenameDenied := doReq(t, h, http.MethodPatch, "/api/notebooks/"+journal.Notebook.ID, bobHeaders(), `{"name":"Hacked"}`)
	if bobRenameDenied.Code != http.StatusNotFound {
		t.Fatalf("bob PATCH alice private notebook = %d, want 404", bobRenameDenied.Code)
	}

	// 3. Alice creates a Household Notebook; Bob can list, nest under it, rename, and move.
	createKitchen := doReq(t, h, http.MethodPost, "/api/notebooks", aliceHeaders(), `{"name":"Kitchen","space":"household"}`)
	if createKitchen.Code != http.StatusCreated {
		t.Fatalf("POST household notebook = %d, want 201: %s", createKitchen.Code, createKitchen.Body.String())
	}
	var kitchen notebookResponse
	if err := json.Unmarshal(createKitchen.Body.Bytes(), &kitchen); err != nil {
		t.Fatalf("decode kitchen notebook: %v", err)
	}

	bobCreateChild := doReq(t, h, http.MethodPost, "/api/notebooks", bobHeaders(), `{"name":"Recipes","space":"household","parent_id":"`+kitchen.Notebook.ID+`"}`)
	if bobCreateChild.Code != http.StatusCreated {
		t.Fatalf("bob POST child under household notebook = %d, want 201: %s", bobCreateChild.Code, bobCreateChild.Body.String())
	}
	var recipes notebookResponse
	if err := json.Unmarshal(bobCreateChild.Body.Bytes(), &recipes); err != nil {
		t.Fatalf("decode recipes notebook: %v", err)
	}

	// Cycle prevention: cannot move Kitchen under its own child Recipes.
	cycleAttempt := doReq(t, h, http.MethodPatch, "/api/notebooks/"+kitchen.Notebook.ID, aliceHeaders(), `{"parent_id":"`+recipes.Notebook.ID+`"}`)
	if cycleAttempt.Code != http.StatusBadRequest {
		t.Fatalf("cycle move = %d, want 400: %s", cycleAttempt.Code, cycleAttempt.Body.String())
	}

	// Bob renames Recipes and moves it to root (parent_id: "").
	bobRename := doReq(t, h, http.MethodPatch, "/api/notebooks/"+recipes.Notebook.ID, bobHeaders(), `{"name":"Dinner Recipes","parent_id":""}`)
	if bobRename.Code != http.StatusOK {
		t.Fatalf("bob PATCH household notebook = %d, want 200: %s", bobRename.Code, bobRename.Body.String())
	}
	var renamed notebookResponse
	if err := json.Unmarshal(bobRename.Body.Bytes(), &renamed); err != nil {
		t.Fatalf("decode renamed notebook: %v", err)
	}
	if renamed.Notebook.Name != "Dinner Recipes" || renamed.Notebook.ParentID != "" {
		t.Fatalf("unexpected renamed notebook: %+v", renamed.Notebook)
	}

	// Bob cannot delete Alice's household notebook (403); Admin can delete it (204).
	bobDeleteDenied := doReq(t, h, http.MethodDelete, "/api/notebooks/"+kitchen.Notebook.ID, bobHeaders(), "")
	if bobDeleteDenied.Code != http.StatusForbidden {
		t.Fatalf("bob DELETE alice household notebook = %d, want 403", bobDeleteDenied.Code)
	}
	adminDeleteOK := doReq(t, h, http.MethodDelete, "/api/notebooks/"+kitchen.Notebook.ID, adminHeaders(), "")
	if adminDeleteOK.Code != http.StatusNoContent {
		t.Fatalf("admin DELETE household notebook = %d, want 204: %s", adminDeleteOK.Code, adminDeleteOK.Body.String())
	}
}

func TestUnifiedNotesSpacesFilteringAndOverrides(t *testing.T) {
	_, h := setupTestEnv(t)

	// 1. Alice creates a Private Notebook "Work" and a database Note inside it.
	nbRec := doReq(t, h, http.MethodPost, "/api/notebooks", aliceHeaders(), `{"name":"Work","space":"private"}`)
	if nbRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notebooks = %d, want 201", nbRec.Code)
	}
	var workNB notebookResponse
	if err := json.Unmarshal(nbRec.Body.Bytes(), &workNB); err != nil {
		t.Fatalf("decode notebook: %v", err)
	}

	dbNoteRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title": "Projects",
		"kind": "database",
		"parent_notebook_id": "`+workNB.Notebook.ID+`"
	}`)
	if dbNoteRec.Code != http.StatusCreated {
		t.Fatalf("POST database note = %d, want 201: %s", dbNoteRec.Code, dbNoteRec.Body.String())
	}
	var dbNote noteResponse
	if err := json.Unmarshal(dbNoteRec.Body.Bytes(), &dbNote); err != nil {
		t.Fatalf("decode dbNote: %v", err)
	}
	if dbNote.Note.Kind != "database" || dbNote.Note.Space != "private" || dbNote.Note.ParentNotebookID != workNB.Notebook.ID || dbNote.Note.Visibility != "private" {
		t.Fatalf("unexpected dbNote fields: %+v", dbNote.Note)
	}

	// 2. Alice creates a pinned Canvas in Private Space with household_view override.
	canvasRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title": "Architecture",
		"kind": "canvas",
		"space": "private",
		"visibility": "household_view",
		"is_pinned": true
	}`)
	if canvasRec.Code != http.StatusCreated {
		t.Fatalf("POST canvas note = %d, want 201: %s", canvasRec.Code, canvasRec.Body.String())
	}
	var canvasNote noteResponse
	if err := json.Unmarshal(canvasRec.Body.Bytes(), &canvasNote); err != nil {
		t.Fatalf("decode canvasNote: %v", err)
	}

	// 3. Alice creates a Household Note (defaults to household_edit) and a private-override Note in Household Space.
	sharedRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title": "Shared Doc",
		"space": "household",
		"body": "Everyone can edit"
	}`)
	if sharedRec.Code != http.StatusCreated {
		t.Fatalf("POST household note = %d, want 201: %s", sharedRec.Code, sharedRec.Body.String())
	}
	var sharedNote noteResponse
	if err := json.Unmarshal(sharedRec.Body.Bytes(), &sharedNote); err != nil {
		t.Fatalf("decode sharedNote: %v", err)
	}
	if sharedNote.Note.Kind != "document" || sharedNote.Note.Space != "household" || sharedNote.Note.Visibility != "household_edit" {
		t.Fatalf("unexpected sharedNote fields: %+v", sharedNote.Note)
	}

	hiddenHouseholdRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title": "Private Draft in Household",
		"space": "household",
		"visibility": "private"
	}`)
	if hiddenHouseholdRec.Code != http.StatusCreated {
		t.Fatalf("POST private-override household note = %d, want 201", hiddenHouseholdRec.Code)
	}
	var hiddenNote noteResponse
	if err := json.Unmarshal(hiddenHouseholdRec.Body.Bytes(), &hiddenNote); err != nil {
		t.Fatalf("decode hiddenNote: %v", err)
	}

	// 4. Bob filtering by space=private sees only Architecture (household_view override), not Projects.
	bobPriv := doReq(t, h, http.MethodGet, "/api/notes?space=private", bobHeaders(), "")
	if bobPriv.Code != http.StatusOK {
		t.Fatalf("bob GET space=private = %d, want 200", bobPriv.Code)
	}
	if !strings.Contains(bobPriv.Body.String(), canvasNote.Note.ID) || strings.Contains(bobPriv.Body.String(), dbNote.Note.ID) {
		t.Fatalf("unexpected bob space=private results: %s", bobPriv.Body.String())
	}

	// 5. Bob filtering by space=household sees Shared Doc, not Private Draft in Household.
	bobHouse := doReq(t, h, http.MethodGet, "/api/notes?space=household", bobHeaders(), "")
	if bobHouse.Code != http.StatusOK {
		t.Fatalf("bob GET space=household = %d, want 200", bobHouse.Code)
	}
	if !strings.Contains(bobHouse.Body.String(), sharedNote.Note.ID) || strings.Contains(bobHouse.Body.String(), hiddenNote.Note.ID) {
		t.Fatalf("unexpected bob space=household results: %s", bobHouse.Body.String())
	}

	// 6. Alice filters by notebook_id and kind.
	byNB := doReq(t, h, http.MethodGet, "/api/notes?notebook_id="+workNB.Notebook.ID, aliceHeaders(), "")
	if byNB.Code != http.StatusOK || !strings.Contains(byNB.Body.String(), dbNote.Note.ID) || strings.Contains(byNB.Body.String(), canvasNote.Note.ID) {
		t.Fatalf("unexpected notebook_id filter results: %d %s", byNB.Code, byNB.Body.String())
	}
	byKind := doReq(t, h, http.MethodGet, "/api/notes?kind=canvas", aliceHeaders(), "")
	if byKind.Code != http.StatusOK || !strings.Contains(byKind.Body.String(), canvasNote.Note.ID) || strings.Contains(byKind.Body.String(), dbNote.Note.ID) {
		t.Fatalf("unexpected kind=canvas filter results: %d %s", byKind.Code, byKind.Body.String())
	}

	// 7. Bob cannot place a note in Alice's private notebook; mismatched space+notebook returns 400.
	bobInAliceNB := doReq(t, h, http.MethodPost, "/api/notes", bobHeaders(), `{"title":"Intruder","parent_notebook_id":"`+workNB.Notebook.ID+`"}`)
	if bobInAliceNB.Code != http.StatusNotFound {
		t.Fatalf("bob POST in alice private notebook = %d, want 404", bobInAliceNB.Code)
	}
	mismatchSpace := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{"title":"Mismatch","space":"household","parent_notebook_id":"`+workNB.Notebook.ID+`"}`)
	if mismatchSpace.Code != http.StatusBadRequest {
		t.Fatalf("mismatched space+notebook = %d, want 400", mismatchSpace.Code)
	}

	// 8. Partial PATCH updates is_pinned without requiring title/body.
	pinRec := doReq(t, h, http.MethodPatch, "/api/notes/"+sharedNote.Note.ID, bobHeaders(), `{"is_pinned":true}`)
	if pinRec.Code != http.StatusOK {
		t.Fatalf("PATCH is_pinned = %d, want 200: %s", pinRec.Code, pinRec.Body.String())
	}
	var pinnedNote noteResponse
	if err := json.Unmarshal(pinRec.Body.Bytes(), &pinnedNote); err != nil {
		t.Fatalf("decode pinnedNote: %v", err)
	}
	if !pinnedNote.Note.IsPinned || pinnedNote.Note.Title != "Shared Doc" {
		t.Fatalf("unexpected pinnedNote: %+v", pinnedNote.Note)
	}

	// 9. Deleting Work notebook preserves Projects note as unfiled.
	delNB := doReq(t, h, http.MethodDelete, "/api/notebooks/"+workNB.Notebook.ID, aliceHeaders(), "")
	if delNB.Code != http.StatusNoContent {
		t.Fatalf("DELETE notebook = %d, want 204", delNB.Code)
	}
	afterDelNote := doReq(t, h, http.MethodGet, "/api/notes/"+dbNote.Note.ID, aliceHeaders(), "")
	if afterDelNote.Code != http.StatusOK {
		t.Fatalf("GET note after notebook delete = %d, want 200", afterDelNote.Code)
	}
	var unfiled noteResponse
	if err := json.Unmarshal(afterDelNote.Body.Bytes(), &unfiled); err != nil {
		t.Fatalf("decode unfiled note: %v", err)
	}
	if unfiled.Note.ParentNotebookID != "" {
		t.Fatalf("expected parent_notebook_id to be cleared after notebook delete, got %q", unfiled.Note.ParentNotebookID)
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

	h := server.New(nil, nil, t.TempDir())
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

func TestRichBlockDocumentNoteRoundTrip(t *testing.T) {
	_, h := setupTestEnv(t)

	initialBody := strings.Join([]string{
		"# Architecture",
		"",
		"[[toc]]",
		"",
		"> [!INFO]",
		"> Initial callout",
		"",
		":::toggle Details",
		"Hidden detail",
		":::",
		"",
		"| Col A | Col B |",
		"| --- | --- |",
		"| 1 | 2 |",
	}, "\n")

	createPayload, _ := json.Marshal(map[string]any{
		"title":      "Rich Block Doc",
		"body":       initialBody,
		"kind":       "document",
		"space":      "private",
		"visibility": "private",
		"tags":       []string{"spec"},
	})
	createRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), string(createPayload))
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes = %d (%s), want 201", createRec.Code, createRec.Body.String())
	}
	var created struct {
		Note struct {
			ID   string `json:"id"`
			Body string `json:"body"`
		} `json:"note"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode created note: %v", err)
	}
	if created.Note.Body != initialBody {
		t.Fatalf("created body mismatch:\ngot:  %q\nwant: %q", created.Note.Body, initialBody)
	}

	updatedBody := strings.Join([]string{
		initialBody,
		"",
		":::bookmark[Ollin](https://ollin.local) Self-hosted",
		"",
		"$$",
		"\\int_0^1 x^2 dx",
		"$$",
		"",
		"```mermaid",
		"graph TD;",
		"  A-->B;",
		"```",
	}, "\n")

	updatePayload, _ := json.Marshal(map[string]any{
		"title": "Rich Block Doc",
		"body":  updatedBody,
		"kind":  "document",
		"space": "private",
		"tags":  []string{"spec"},
	})
	putRec := doReq(t, h, http.MethodPut, "/api/notes/"+created.Note.ID, aliceHeaders(), string(updatePayload))
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/notes/%s = %d (%s), want 200", created.Note.ID, putRec.Code, putRec.Body.String())
	}

	getRec := doReq(t, h, http.MethodGet, "/api/notes/"+created.Note.ID, aliceHeaders(), "")
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET /api/notes/%s = %d, want 200", created.Note.ID, getRec.Code)
	}
	var reloaded struct {
		Note struct {
			Body string `json:"body"`
		} `json:"note"`
	}
	if err := json.Unmarshal(getRec.Body.Bytes(), &reloaded); err != nil {
		t.Fatalf("decode reloaded note: %v", err)
	}
	if reloaded.Note.Body != updatedBody {
		t.Fatalf("reloaded body mismatch:\ngot:  %q\nwant: %q", reloaded.Note.Body, updatedBody)
	}
}
