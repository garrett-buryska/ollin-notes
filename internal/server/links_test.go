package server_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"
)

func TestHierarchicalTagExtractionAndFiltering(t *testing.T) {
	_, h := setupTestEnv(t)

	body := "Working on #work/ollin/notes and #personal/journal.\n\n# Heading is not a tag\n\n`#code/tag` is ignored."
	payload, _ := json.Marshal(map[string]any{
		"title": "Tag Extraction Note",
		"body":  body,
		"tags":  []string{"manual"},
	})
	rec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), string(payload))
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes = %d (%s), want 201", rec.Code, rec.Body.String())
	}

	var created struct {
		Note struct {
			ID   string   `json:"id"`
			Tags []string `json:"tags"`
		} `json:"note"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode created note: %v", err)
	}

	for _, want := range []string{"manual", "work/ollin/notes", "personal/journal"} {
		if !slices.Contains(created.Note.Tags, want) {
			t.Fatalf("expected tag %q in %v", want, created.Note.Tags)
		}
	}
	for _, unwanted := range []string{"heading", "code/tag"} {
		if slices.Contains(created.Note.Tags, unwanted) {
			t.Fatalf("did not expect tag %q in %v", unwanted, created.Note.Tags)
		}
	}

	for _, queryTag := range []string{"work", "work/ollin", "work/ollin/notes", "personal"} {
		listRec := doReq(t, h, http.MethodGet, "/api/notes?tag="+queryTag, aliceHeaders(), "")
		if listRec.Code != http.StatusOK {
			t.Fatalf("GET /api/notes?tag=%s = %d, want 200", queryTag, listRec.Code)
		}
		var listResp struct {
			Notes []struct {
				ID string `json:"id"`
			} `json:"notes"`
		}
		if err := json.Unmarshal(listRec.Body.Bytes(), &listResp); err != nil {
			t.Fatalf("decode list response: %v", err)
		}
		if len(listResp.Notes) != 1 || listResp.Notes[0].ID != created.Note.ID {
			t.Fatalf("GET /api/notes?tag=%s got %+v, want [%s]", queryTag, listResp.Notes, created.Note.ID)
		}
	}

	noMatchRec := doReq(t, h, http.MethodGet, "/api/notes?tag=wor", aliceHeaders(), "")
	if noMatchRec.Code != http.StatusOK {
		t.Fatalf("GET /api/notes?tag=wor = %d, want 200", noMatchRec.Code)
	}
	var noMatchResp struct {
		Notes []struct {
			ID string `json:"id"`
		} `json:"notes"`
	}
	if err := json.Unmarshal(noMatchRec.Body.Bytes(), &noMatchResp); err != nil {
		t.Fatalf("decode no-match response: %v", err)
	}
	if len(noMatchResp.Notes) != 0 {
		t.Fatalf("GET /api/notes?tag=wor got %+v, want empty", noMatchResp.Notes)
	}
}

func TestWikiLinksBacklinksAndGraphPermissions(t *testing.T) {
	_, h := setupTestEnv(t)

	// Bob creates a household-visible hub note.
	hubPayload, _ := json.Marshal(map[string]any{
		"title":      "Shared Hub",
		"body":       "Central hub.",
		"space":      "household",
		"visibility": "household_view",
	})
	hubRec := doReq(t, h, http.MethodPost, "/api/notes", bobHeaders(), string(hubPayload))
	if hubRec.Code != http.StatusCreated {
		t.Fatalf("create hub = %d (%s), want 201", hubRec.Code, hubRec.Body.String())
	}
	var hubResp struct {
		Note struct {
			ID string `json:"id"`
		} `json:"note"`
	}
	_ = json.Unmarshal(hubRec.Body.Bytes(), &hubResp)

	// Bob creates another household note linking to Shared Hub and a not-yet-created note.
	bobLinkPayload, _ := json.Marshal(map[string]any{
		"title":      "Bob Overview",
		"body":       "See [[Shared Hub]] and [[Future Topic|the future]].",
		"space":      "household",
		"visibility": "household_edit",
	})
	bobLinkRec := doReq(t, h, http.MethodPost, "/api/notes", bobHeaders(), string(bobLinkPayload))
	if bobLinkRec.Code != http.StatusCreated {
		t.Fatalf("create bob link note = %d (%s), want 201", bobLinkRec.Code, bobLinkRec.Body.String())
	}
	var bobLinkResp struct {
		Note struct {
			ID string `json:"id"`
		} `json:"note"`
	}
	_ = json.Unmarshal(bobLinkRec.Body.Bytes(), &bobLinkResp)

	// Alice creates a PRIVATE note linking to Shared Hub.
	aliceSecretPayload, _ := json.Marshal(map[string]any{
		"title":      "Alice Secret",
		"body":       "Private thoughts about [[Shared Hub]].",
		"space":      "private",
		"visibility": "private",
	})
	aliceSecretRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), string(aliceSecretPayload))
	if aliceSecretRec.Code != http.StatusCreated {
		t.Fatalf("create alice secret = %d (%s), want 201", aliceSecretRec.Code, aliceSecretRec.Body.String())
	}
	var aliceSecretResp struct {
		Note struct {
			ID string `json:"id"`
		} `json:"note"`
	}
	_ = json.Unmarshal(aliceSecretRec.Body.Bytes(), &aliceSecretResp)

	// Bob queries backlinks on Shared Hub: must see Bob Overview, must NOT see Alice Secret.
	bobBacklinksRec := doReq(t, h, http.MethodGet, "/api/notes/"+hubResp.Note.ID+"/backlinks", bobHeaders(), "")
	if bobBacklinksRec.Code != http.StatusOK {
		t.Fatalf("bob backlinks = %d (%s), want 200", bobBacklinksRec.Code, bobBacklinksRec.Body.String())
	}
	var bobBacklinks struct {
		Backlinks []struct {
			ID    string `json:"id"`
			Title string `json:"title"`
		} `json:"backlinks"`
	}
	_ = json.Unmarshal(bobBacklinksRec.Body.Bytes(), &bobBacklinks)
	if len(bobBacklinks.Backlinks) != 1 || bobBacklinks.Backlinks[0].ID != bobLinkResp.Note.ID {
		t.Fatalf("bob backlinks = %+v, want only Bob Overview (%s)", bobBacklinks.Backlinks, bobLinkResp.Note.ID)
	}

	// Alice queries backlinks on Shared Hub: sees both Bob Overview and Alice Secret.
	aliceBacklinksRec := doReq(t, h, http.MethodGet, "/api/notes/"+hubResp.Note.ID+"/backlinks", aliceHeaders(), "")
	if aliceBacklinksRec.Code != http.StatusOK {
		t.Fatalf("alice backlinks = %d, want 200", aliceBacklinksRec.Code)
	}
	var aliceBacklinks struct {
		Backlinks []struct {
			ID string `json:"id"`
		} `json:"backlinks"`
	}
	_ = json.Unmarshal(aliceBacklinksRec.Body.Bytes(), &aliceBacklinks)
	if len(aliceBacklinks.Backlinks) != 2 {
		t.Fatalf("alice backlinks count = %d, want 2", len(aliceBacklinks.Backlinks))
	}

	// Bob's graph must exclude Alice Secret and its edge.
	bobGraphRec := doReq(t, h, http.MethodGet, "/api/graph", bobHeaders(), "")
	if bobGraphRec.Code != http.StatusOK {
		t.Fatalf("bob graph = %d, want 200", bobGraphRec.Code)
	}
	var bobGraph struct {
		Nodes []struct {
			ID string `json:"id"`
		} `json:"nodes"`
		Edges []struct {
			Source string `json:"source"`
			Target string `json:"target"`
		} `json:"edges"`
	}
	_ = json.Unmarshal(bobGraphRec.Body.Bytes(), &bobGraph)
	for _, n := range bobGraph.Nodes {
		if n.ID == aliceSecretResp.Note.ID {
			t.Fatalf("bob graph leaked Alice Secret node")
		}
	}
	if len(bobGraph.Edges) != 1 || bobGraph.Edges[0].Source != bobLinkResp.Note.ID || bobGraph.Edges[0].Target != hubResp.Note.ID {
		t.Fatalf("bob graph edges = %+v, want single edge Bob Overview -> Shared Hub", bobGraph.Edges)
	}

	// Creating Future Topic later resolves the dangling link from Bob Overview.
	futurePayload, _ := json.Marshal(map[string]any{
		"title":      "Future Topic",
		"body":       "Now it exists.",
		"space":      "household",
		"visibility": "household_view",
	})
	futureRec := doReq(t, h, http.MethodPost, "/api/notes", bobHeaders(), string(futurePayload))
	if futureRec.Code != http.StatusCreated {
		t.Fatalf("create future topic = %d, want 201", futureRec.Code)
	}
	var futureResp struct {
		Note struct {
			ID string `json:"id"`
		} `json:"note"`
	}
	_ = json.Unmarshal(futureRec.Body.Bytes(), &futureResp)

	futureBacklinksRec := doReq(t, h, http.MethodGet, "/api/notes/"+futureResp.Note.ID+"/backlinks", bobHeaders(), "")
	var futureBacklinks struct {
		Backlinks []struct {
			ID string `json:"id"`
		} `json:"backlinks"`
	}
	_ = json.Unmarshal(futureBacklinksRec.Body.Bytes(), &futureBacklinks)
	if len(futureBacklinks.Backlinks) != 1 || futureBacklinks.Backlinks[0].ID != bobLinkResp.Note.ID {
		t.Fatalf("future topic backlinks = %+v, want Bob Overview", futureBacklinks.Backlinks)
	}

	// Removing [[Shared Hub]] from Bob Overview removes the backlink.
	patchPayload, _ := json.Marshal(map[string]any{
		"body": "No more hub link.",
	})
	patchRec := doReq(t, h, http.MethodPatch, "/api/notes/"+bobLinkResp.Note.ID, bobHeaders(), string(patchPayload))
	if patchRec.Code != http.StatusOK {
		t.Fatalf("patch bob note = %d, want 200", patchRec.Code)
	}
	bobBacklinksAfter := doReq(t, h, http.MethodGet, "/api/notes/"+hubResp.Note.ID+"/backlinks", bobHeaders(), "")
	_ = json.Unmarshal(bobBacklinksAfter.Body.Bytes(), &bobBacklinks)
	if len(bobBacklinks.Backlinks) != 0 {
		t.Fatalf("expected 0 backlinks after link removal, got %+v", bobBacklinks.Backlinks)
	}
}
