package server_test

import (
	"encoding/json"
	"net/http"
	"testing"
)

type notesListResponse struct {
	Notes []struct {
		ID               string   `json:"id"`
		Title            string   `json:"title"`
		Kind             string   `json:"kind"`
		Space            string   `json:"space"`
		ParentNotebookID string   `json:"parent_notebook_id"`
		Visibility       string   `json:"visibility"`
		Tags             []string `json:"tags"`
	} `json:"notes"`
}

func TestSearchNotesEndpoint(t *testing.T) {
	_, h := setupTestEnv(t)

	// Create a private notebook for Alice and a household notebook.
	privNbRec := doReq(t, h, http.MethodPost, "/api/notebooks", aliceHeaders(), `{"name":"Research","space":"private"}`)
	if privNbRec.Code != http.StatusCreated {
		t.Fatalf("create private notebook = %d: %s", privNbRec.Code, privNbRec.Body.String())
	}
	var privNb notebookResponse
	if err := json.Unmarshal(privNbRec.Body.Bytes(), &privNb); err != nil {
		t.Fatalf("decode private notebook: %v", err)
	}

	houseNbRec := doReq(t, h, http.MethodPost, "/api/notebooks", aliceHeaders(), `{"name":"Kitchen","space":"household"}`)
	if houseNbRec.Code != http.StatusCreated {
		t.Fatalf("create household notebook = %d: %s", houseNbRec.Code, houseNbRec.Body.String())
	}
	var houseNb notebookResponse
	if err := json.Unmarshal(houseNbRec.Body.Bytes(), &houseNb); err != nil {
		t.Fatalf("decode household notebook: %v", err)
	}

	// Create 3 notes:
	// 1. Private document in Research notebook with tag "work/ai"
	n1Rec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title": "Vector Search Architecture",
		"body": "Using PostgreSQL tsvector and GIN indexes for fast retrieval.",
		"kind": "document",
		"space": "private",
		"parent_notebook_id": "`+privNb.Notebook.ID+`",
		"visibility": "private",
		"tags": ["work/ai"]
	}`)
	if n1Rec.Code != http.StatusCreated {
		t.Fatalf("create n1 = %d: %s", n1Rec.Code, n1Rec.Body.String())
	}
	var n1 noteResponse
	_ = json.Unmarshal(n1Rec.Body.Bytes(), &n1)

	// 2. Household canvas in Kitchen notebook with tag "home/design"
	n2Rec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title": "Kitchen Architecture Sketch",
		"body": "PostgreSQL layout notes? No, island dimensions and lighting.",
		"kind": "canvas",
		"space": "household",
		"parent_notebook_id": "`+houseNb.Notebook.ID+`",
		"visibility": "household_view",
		"tags": ["home/design"]
	}`)
	if n2Rec.Code != http.StatusCreated {
		t.Fatalf("create n2 = %d: %s", n2Rec.Code, n2Rec.Body.String())
	}
	var n2 noteResponse
	_ = json.Unmarshal(n2Rec.Body.Bytes(), &n2)

	// 3. Household document in Kitchen notebook with tag "home/recipes"
	n3Rec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), `{
		"title": "Sourdough Starter",
		"body": "Feed with rye flour and water.",
		"kind": "document",
		"space": "household",
		"parent_notebook_id": "`+houseNb.Notebook.ID+`",
		"visibility": "household_edit",
		"tags": ["home/recipes"]
	}`)
	if n3Rec.Code != http.StatusCreated {
		t.Fatalf("create n3 = %d: %s", n3Rec.Code, n3Rec.Body.String())
	}
	var n3 noteResponse
	_ = json.Unmarshal(n3Rec.Body.Bytes(), &n3)

	// 1. Full-text search for "architecture" as Alice returns both n1 and n2.
	rec := doReq(t, h, http.MethodGet, "/api/notes/search?q=architecture", aliceHeaders(), "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/notes/search = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	var res notesListResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatalf("decode search response: %v", err)
	}
	if len(res.Notes) != 2 {
		t.Fatalf("expected 2 results for architecture as Alice, got %d: %+v", len(res.Notes), res.Notes)
	}

	// 2. Visibility rule: Bob searches "architecture" and only sees household n2, not private n1.
	bobRec := doReq(t, h, http.MethodGet, "/api/notes/search?q=architecture", bobHeaders(), "")
	if bobRec.Code != http.StatusOK {
		t.Fatalf("bob GET /api/notes/search = %d, want 200: %s", bobRec.Code, bobRec.Body.String())
	}
	var bobRes notesListResponse
	_ = json.Unmarshal(bobRec.Body.Bytes(), &bobRes)
	if len(bobRes.Notes) != 1 || bobRes.Notes[0].ID != n2.Note.ID {
		t.Fatalf("expected only n2 for Bob, got %+v", bobRes.Notes)
	}

	// 3. Filter by kind=canvas + space=household + notebook_id + hierarchical tag=home.
	filteredRec := doReq(t, h, http.MethodGet, "/api/notes/search?q=architecture&space=household&kind=canvas&notebook_id="+houseNb.Notebook.ID+"&tag=home", aliceHeaders(), "")
	if filteredRec.Code != http.StatusOK {
		t.Fatalf("filtered search = %d: %s", filteredRec.Code, filteredRec.Body.String())
	}
	var filteredRes notesListResponse
	_ = json.Unmarshal(filteredRec.Body.Bytes(), &filteredRes)
	if len(filteredRes.Notes) != 1 || filteredRes.Notes[0].ID != n2.Note.ID {
		t.Fatalf("expected only n2 for filtered search, got %+v", filteredRes.Notes)
	}

	// 4. Filter by tag=work without q still works via search endpoint.
	tagOnlyRec := doReq(t, h, http.MethodGet, "/api/notes/search?tag=work", aliceHeaders(), "")
	if tagOnlyRec.Code != http.StatusOK {
		t.Fatalf("tag-only search = %d: %s", tagOnlyRec.Code, tagOnlyRec.Body.String())
	}
	var tagOnlyRes notesListResponse
	_ = json.Unmarshal(tagOnlyRec.Body.Bytes(), &tagOnlyRes)
	if len(tagOnlyRes.Notes) != 1 || tagOnlyRes.Notes[0].ID != n1.Note.ID {
		t.Fatalf("expected only n1 for tag=work, got %+v", tagOnlyRes.Notes)
	}

	// 5. Invalid filters return 400.
	badSpace := doReq(t, h, http.MethodGet, "/api/notes/search?space=invalid", aliceHeaders(), "")
	if badSpace.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid space, got %d", badSpace.Code)
	}
}

func TestDailyNoteIdempotentCreation(t *testing.T) {
	_, h := setupTestEnv(t)

	type dailyResp struct {
		Created  bool `json:"created"`
		Notebook struct {
			ID    string `json:"id"`
			Name  string `json:"name"`
			Space string `json:"space"`
		} `json:"notebook"`
		Note struct {
			ID               string   `json:"id"`
			Title            string   `json:"title"`
			Kind             string   `json:"kind"`
			Space            string   `json:"space"`
			Visibility       string   `json:"visibility"`
			ParentNotebookID string   `json:"parent_notebook_id"`
			Tags             []string `json:"tags"`
		} `json:"note"`
	}

	// 1. First call creates the private "Daily Notes" notebook and today's YYYY-MM-DD note.
	firstRec := doReq(t, h, http.MethodPost, "/api/notes/daily", aliceHeaders(), `{"date":"2026-12-06"}`)
	if firstRec.Code != http.StatusCreated {
		t.Fatalf("first POST /api/notes/daily = %d, want 201: %s", firstRec.Code, firstRec.Body.String())
	}
	var first dailyResp
	if err := json.Unmarshal(firstRec.Body.Bytes(), &first); err != nil {
		t.Fatalf("decode first daily response: %v", err)
	}
	if !first.Created {
		t.Fatalf("expected created=true on first call")
	}
	if first.Notebook.Name != "Daily Notes" || first.Notebook.Space != "private" {
		t.Fatalf("unexpected daily notebook: %+v", first.Notebook)
	}
	if first.Note.Title != "2026-12-06" || first.Note.Space != "private" || first.Note.Visibility != "private" || first.Note.ParentNotebookID != first.Notebook.ID {
		t.Fatalf("unexpected daily note: %+v", first.Note)
	}

	// 2. Second call is idempotent: returns the exact same notebook and note with created=false.
	secondRec := doReq(t, h, http.MethodPost, "/api/notes/daily", aliceHeaders(), `{"date":"2026-12-06"}`)
	if secondRec.Code != http.StatusOK {
		t.Fatalf("second POST /api/notes/daily = %d, want 200: %s", secondRec.Code, secondRec.Body.String())
	}
	var second dailyResp
	_ = json.Unmarshal(secondRec.Body.Bytes(), &second)
	if second.Created {
		t.Fatalf("expected created=false on second call")
	}
	if second.Note.ID != first.Note.ID || second.Notebook.ID != first.Notebook.ID {
		t.Fatalf("expected same IDs on idempotent call: first=(%s,%s) second=(%s,%s)", first.Notebook.ID, first.Note.ID, second.Notebook.ID, second.Note.ID)
	}

	// 3. Bob gets his own private Daily Notes notebook and 2026-12-06 note.
	bobRec := doReq(t, h, http.MethodPost, "/api/notes/daily", bobHeaders(), `{"date":"2026-12-06"}`)
	if bobRec.Code != http.StatusCreated {
		t.Fatalf("bob POST /api/notes/daily = %d, want 201: %s", bobRec.Code, bobRec.Body.String())
	}
	var bobResp dailyResp
	_ = json.Unmarshal(bobRec.Body.Bytes(), &bobResp)
	if bobResp.Notebook.ID == first.Notebook.ID || bobResp.Note.ID == first.Note.ID {
		t.Fatalf("expected Bob to get his own private Daily Notes notebook and note")
	}

	// 4. Invalid date format returns 400.
	badDate := doReq(t, h, http.MethodPost, "/api/notes/daily", aliceHeaders(), `{"date":"not-a-date"}`)
	if badDate.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid date, got %d", badDate.Code)
	}
}
