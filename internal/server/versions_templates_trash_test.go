package server_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
)

type noteVersionDTO struct {
	ID               string   `json:"id"`
	NoteID           string   `json:"note_id"`
	Title            string   `json:"title"`
	Body             string   `json:"body"`
	Kind             string   `json:"kind"`
	Tags             []string `json:"tags"`
	EditedBy         string   `json:"edited_by"`
	EditedByUsername string   `json:"edited_by_username"`
	CreatedAt        string   `json:"created_at"`
}

func TestNoteVersionHistoryCappingAndRestore(t *testing.T) {
	_, h := setupTestEnv(t)

	// 1. Alice creates a Note.
	createRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{"title":"Draft 0","body":"Body 0","tags":["v0"]}`)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes = %d, want 201: %s", createRec.Code, createRec.Body.String())
	}
	var created noteResponse
	if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode created note: %v", err)
	}
	noteID := created.Note.ID

	// 2. A metadata-only update (pinning) or identical save should NOT create a version snapshot.
	pinRec := doReq(t, h, http.MethodPatch, "/api/notes/"+noteID, aliceHeaders(), `{"is_pinned":true}`)
	if pinRec.Code != http.StatusOK {
		t.Fatalf("PATCH pin = %d, want 200: %s", pinRec.Code, pinRec.Body.String())
	}
	emptyVersionsRec := doReq(t, h, http.MethodGet, "/api/notes/"+noteID+"/versions", aliceHeaders(), "")
	if emptyVersionsRec.Code != http.StatusOK {
		t.Fatalf("GET versions = %d, want 200: %s", emptyVersionsRec.Code, emptyVersionsRec.Body.String())
	}
	var emptyList struct {
		Versions []noteVersionDTO `json:"versions"`
	}
	if err := json.Unmarshal(emptyVersionsRec.Body.Bytes(), &emptyList); err != nil {
		t.Fatalf("decode versions: %v", err)
	}
	if len(emptyList.Versions) != 0 {
		t.Fatalf("expected 0 versions after metadata-only edit, got %d", len(emptyList.Versions))
	}

	// 3. Perform 55 significant edits; only the 50 most recent snapshots should be retained.
	for i := 1; i <= 55; i++ {
		payload := fmt.Sprintf(`{"title":"Draft %d","body":"Body %d"}`, i, i)
		updRec := doReq(t, h, http.MethodPut, "/api/notes/"+noteID, aliceHeaders(), payload)
		if updRec.Code != http.StatusOK {
			t.Fatalf("PUT edit %d = %d, want 200: %s", i, updRec.Code, updRec.Body.String())
		}
	}

	versionsRec := doReq(t, h, http.MethodGet, "/api/notes/"+noteID+"/versions", aliceHeaders(), "")
	if versionsRec.Code != http.StatusOK {
		t.Fatalf("GET versions = %d, want 200: %s", versionsRec.Code, versionsRec.Body.String())
	}
	var list struct {
		Versions []noteVersionDTO `json:"versions"`
	}
	if err := json.Unmarshal(versionsRec.Body.Bytes(), &list); err != nil {
		t.Fatalf("decode versions: %v", err)
	}
	if len(list.Versions) != 50 {
		t.Fatalf("len(versions) = %d, want 50", len(list.Versions))
	}
	// Newest snapshot should be Draft 54 (state before edit 55); oldest retained should be Draft 5.
	if list.Versions[0].Title != "Draft 54" {
		t.Fatalf("newest version title = %q, want %q", list.Versions[0].Title, "Draft 54")
	}
	if list.Versions[49].Title != "Draft 5" {
		t.Fatalf("oldest retained version title = %q, want %q", list.Versions[49].Title, "Draft 5")
	}

	// 4. Bob cannot read or restore Alice's private note versions.
	bobGet := doReq(t, h, http.MethodGet, "/api/notes/"+noteID+"/versions", bobHeaders(), "")
	if bobGet.Code != http.StatusNotFound {
		t.Fatalf("bob GET private versions = %d, want 404", bobGet.Code)
	}

	// 5. Alice restores Draft 5.
	targetVersionID := list.Versions[49].ID
	restoreRec := doReq(t, h, http.MethodPost, "/api/notes/"+noteID+"/versions/"+targetVersionID+"/restore", aliceHeaders(), "")
	if restoreRec.Code != http.StatusOK {
		t.Fatalf("POST restore = %d, want 200: %s", restoreRec.Code, restoreRec.Body.String())
	}
	var restored noteResponse
	if err := json.Unmarshal(restoreRec.Body.Bytes(), &restored); err != nil {
		t.Fatalf("decode restored note: %v", err)
	}
	if restored.Note.Title != "Draft 5" || restored.Note.Body != "Body 5" {
		t.Fatalf("restored note = (%q, %q), want (Draft 5, Body 5)", restored.Note.Title, restored.Note.Body)
	}

	// 6. Restoring should also snapshot the pre-restore state (Draft 55) and remain capped at 50.
	afterRestoreRec := doReq(t, h, http.MethodGet, "/api/notes/"+noteID+"/versions", aliceHeaders(), "")
	var afterList struct {
		Versions []noteVersionDTO `json:"versions"`
	}
	if err := json.Unmarshal(afterRestoreRec.Body.Bytes(), &afterList); err != nil {
		t.Fatalf("decode versions after restore: %v", err)
	}
	if len(afterList.Versions) != 50 {
		t.Fatalf("len(versions) after restore = %d, want 50", len(afterList.Versions))
	}
	if afterList.Versions[0].Title != "Draft 55" {
		t.Fatalf("newest version after restore = %q, want %q", afterList.Versions[0].Title, "Draft 55")
	}
}

func TestTemplatesSaveAndInstantiateIntoNotebook(t *testing.T) {
	_, h := setupTestEnv(t)

	// 1. Alice creates a Note and saves it as a Template.
	createRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title":"Weekly Review Template",
		"body":"## Wins\n\n## Next Week",
		"kind":"document",
		"tags":["review"]
	}`)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes = %d, want 201: %s", createRec.Code, createRec.Body.String())
	}
	var tplNote noteResponse
	if err := json.Unmarshal(createRec.Body.Bytes(), &tplNote); err != nil {
		t.Fatalf("decode note: %v", err)
	}

	markRec := doReq(t, h, http.MethodPatch, "/api/notes/"+tplNote.Note.ID, aliceHeaders(), `{"is_template":true}`)
	if markRec.Code != http.StatusOK {
		t.Fatalf("PATCH is_template = %d, want 200: %s", markRec.Code, markRec.Body.String())
	}

	// 2. Filtering ?is_template=true returns only templates.
	nonTplRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{"title":"Regular Note","body":"Hello"}`)
	if nonTplRec.Code != http.StatusCreated {
		t.Fatalf("POST regular note = %d, want 201", nonTplRec.Code)
	}
	listTplRec := doReq(t, h, http.MethodGet, "/api/notes?is_template=true", aliceHeaders(), "")
	if listTplRec.Code != http.StatusOK {
		t.Fatalf("GET ?is_template=true = %d, want 200: %s", listTplRec.Code, listTplRec.Body.String())
	}
	var tplList struct {
		Notes []struct {
			ID string `json:"id"`
		} `json:"notes"`
	}
	if err := json.Unmarshal(listTplRec.Body.Bytes(), &tplList); err != nil {
		t.Fatalf("decode templates list: %v", err)
	}
	if len(tplList.Notes) != 1 || tplList.Notes[0].ID != tplNote.Note.ID {
		t.Fatalf("expected 1 template (%s), got %+v", tplNote.Note.ID, tplList.Notes)
	}

	// 3. Alice creates a Notebook and instantiates the Template into it.
	nbRec := doReq(t, h, http.MethodPost, "/api/notebooks", aliceHeaders(), `{"name":"Reviews","space":"private"}`)
	if nbRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notebooks = %d, want 201", nbRec.Code)
	}
	var nb notebookResponse
	if err := json.Unmarshal(nbRec.Body.Bytes(), &nb); err != nil {
		t.Fatalf("decode notebook: %v", err)
	}

	instRec := doReq(t, h, http.MethodPost, "/api/templates/"+tplNote.Note.ID+"/instantiate", aliceHeaders(), fmt.Sprintf(`{
		"title":"Week 49 Review",
		"space":"private",
		"parent_notebook_id":%q
	}`, nb.Notebook.ID))
	if instRec.Code != http.StatusCreated {
		t.Fatalf("POST instantiate = %d, want 201: %s", instRec.Code, instRec.Body.String())
	}
	var instantiated noteResponse
	if err := json.Unmarshal(instRec.Body.Bytes(), &instantiated); err != nil {
		t.Fatalf("decode instantiated note: %v", err)
	}
	if instantiated.Note.ID == tplNote.Note.ID {
		t.Fatalf("instantiated note must have a new ID")
	}
	if instantiated.Note.IsTemplate {
		t.Fatalf("instantiated note must not be a template")
	}
	if instantiated.Note.Title != "Week 49 Review" || instantiated.Note.Body != "## Wins\n\n## Next Week" {
		t.Fatalf("instantiated note content mismatch: %+v", instantiated.Note)
	}
	if instantiated.Note.ParentNotebookID != nb.Notebook.ID {
		t.Fatalf("parent_notebook_id = %q, want %q", instantiated.Note.ParentNotebookID, nb.Notebook.ID)
	}

	// 4. Bob cannot instantiate Alice's private template.
	bobDenied := doReq(t, h, http.MethodPost, "/api/templates/"+tplNote.Note.ID+"/instantiate", bobHeaders(), `{}`)
	if bobDenied.Code != http.StatusNotFound {
		t.Fatalf("bob instantiate private template = %d, want 404", bobDenied.Code)
	}
}

func TestTrashSoftDeleteRestorePurgeAnd30DayCleanup(t *testing.T) {
	pool, h := setupTestEnv(t)

	// 1. Alice creates a Note and a Notebook, then deletes both.
	noteRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{"title":"Trash Me","body":"Old draft"}`)
	if noteRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes = %d, want 201", noteRec.Code)
	}
	var noteRes noteResponse
	if err := json.Unmarshal(noteRec.Body.Bytes(), &noteRes); err != nil {
		t.Fatalf("decode note: %v", err)
	}

	nbRec := doReq(t, h, http.MethodPost, "/api/notebooks", aliceHeaders(), `{"name":"Old Notebook","space":"private"}`)
	if nbRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notebooks = %d, want 201", nbRec.Code)
	}
	var nbRes notebookResponse
	if err := json.Unmarshal(nbRec.Body.Bytes(), &nbRes); err != nil {
		t.Fatalf("decode notebook: %v", err)
	}

	if del := doReq(t, h, http.MethodDelete, "/api/notes/"+noteRes.Note.ID, aliceHeaders(), ""); del.Code != http.StatusNoContent {
		t.Fatalf("DELETE note = %d, want 204", del.Code)
	}
	if del := doReq(t, h, http.MethodDelete, "/api/notebooks/"+nbRes.Notebook.ID, aliceHeaders(), ""); del.Code != http.StatusNoContent {
		t.Fatalf("DELETE notebook = %d, want 204", del.Code)
	}

	// 2. Both appear in Alice's Trash, and not in Bob's Trash.
	trashRec := doReq(t, h, http.MethodGet, "/api/trash", aliceHeaders(), "")
	if trashRec.Code != http.StatusOK {
		t.Fatalf("GET /api/trash = %d, want 200: %s", trashRec.Code, trashRec.Body.String())
	}
	var trash struct {
		Notes     []struct{ ID string `json:"id"` } `json:"notes"`
		Notebooks []struct{ ID string `json:"id"` } `json:"notebooks"`
	}
	if err := json.Unmarshal(trashRec.Body.Bytes(), &trash); err != nil {
		t.Fatalf("decode trash: %v", err)
	}
	if len(trash.Notes) != 1 || trash.Notes[0].ID != noteRes.Note.ID {
		t.Fatalf("expected 1 trashed note, got %+v", trash.Notes)
	}
	if len(trash.Notebooks) != 1 || trash.Notebooks[0].ID != nbRes.Notebook.ID {
		t.Fatalf("expected 1 trashed notebook, got %+v", trash.Notebooks)
	}

	bobTrash := doReq(t, h, http.MethodGet, "/api/trash", bobHeaders(), "")
	var bobTrashData struct {
		Notes     []struct{ ID string `json:"id"` } `json:"notes"`
		Notebooks []struct{ ID string `json:"id"` } `json:"notebooks"`
	}
	if err := json.Unmarshal(bobTrash.Body.Bytes(), &bobTrashData); err != nil {
		t.Fatalf("decode bob trash: %v", err)
	}
	if len(bobTrashData.Notes) != 0 || len(bobTrashData.Notebooks) != 0 {
		t.Fatalf("bob should not see alice private trash: %+v", bobTrashData)
	}

	// 3. Alice restores both items.
	if res := doReq(t, h, http.MethodPost, "/api/trash/notes/"+noteRes.Note.ID+"/restore", aliceHeaders(), ""); res.Code != http.StatusOK {
		t.Fatalf("restore note = %d, want 200: %s", res.Code, res.Body.String())
	}
	if res := doReq(t, h, http.MethodPost, "/api/trash/notebooks/"+nbRes.Notebook.ID+"/restore", aliceHeaders(), ""); res.Code != http.StatusOK {
		t.Fatalf("restore notebook = %d, want 200: %s", res.Code, res.Body.String())
	}
	if get := doReq(t, h, http.MethodGet, "/api/notes/"+noteRes.Note.ID, aliceHeaders(), ""); get.Code != http.StatusOK {
		t.Fatalf("GET restored note = %d, want 200", get.Code)
	}

	// 4. Alice deletes both again and permanently purges them.
	_ = doReq(t, h, http.MethodDelete, "/api/notes/"+noteRes.Note.ID, aliceHeaders(), "")
	_ = doReq(t, h, http.MethodDelete, "/api/notebooks/"+nbRes.Notebook.ID, aliceHeaders(), "")
	if purge := doReq(t, h, http.MethodDelete, "/api/trash/notes/"+noteRes.Note.ID, aliceHeaders(), ""); purge.Code != http.StatusNoContent {
		t.Fatalf("purge note = %d, want 204: %s", purge.Code, purge.Body.String())
	}
	if purge := doReq(t, h, http.MethodDelete, "/api/trash/notebooks/"+nbRes.Notebook.ID, aliceHeaders(), ""); purge.Code != http.StatusNoContent {
		t.Fatalf("purge notebook = %d, want 204: %s", purge.Code, purge.Body.String())
	}

	// 5. Items older than 30 days are automatically purged.
	expNoteRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{"title":"Expired Note","body":"Bye"}`)
	var expNote noteResponse
	_ = json.Unmarshal(expNoteRec.Body.Bytes(), &expNote)
	_ = doReq(t, h, http.MethodDelete, "/api/notes/"+expNote.Note.ID, aliceHeaders(), "")

	if _, err := pool.Exec(context.Background(), `UPDATE notes SET deleted_at = now() - interval '31 days' WHERE id = $1::uuid`, expNote.Note.ID); err != nil {
		t.Fatalf("backdate deleted_at: %v", err)
	}

	afterExpiryRec := doReq(t, h, http.MethodGet, "/api/trash", aliceHeaders(), "")
	var afterExpiry struct {
		Notes     []struct{ ID string `json:"id"` } `json:"notes"`
		Notebooks []struct{ ID string `json:"id"` } `json:"notebooks"`
	}
	_ = json.Unmarshal(afterExpiryRec.Body.Bytes(), &afterExpiry)
	if len(afterExpiry.Notes) != 0 {
		t.Fatalf("expected expired note to be auto-purged, got %+v", afterExpiry.Notes)
	}

	var count int
	if err := pool.QueryRow(context.Background(), `SELECT COUNT(*) FROM notes WHERE id = $1::uuid`, expNote.Note.ID).Scan(&count); err != nil {
		t.Fatalf("count expired note: %v", err)
	}
	if count != 0 {
		t.Fatalf("expected expired note row to be deleted from DB, count = %d", count)
	}
}

