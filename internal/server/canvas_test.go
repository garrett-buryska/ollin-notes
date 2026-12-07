package server_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestCanvasNoteCreateUpdateAndReload(t *testing.T) {
	_, h := setupTestEnv(t)

	initialScene := `{"type":"excalidraw","version":2,"source":"ollin-notes","elements":[],"appState":{"viewBackgroundColor":"#faf7f0"},"files":{}}`
	createPayload, err := json.Marshal(map[string]any{
		"title":      "System Architecture",
		"body":       initialScene,
		"kind":       "canvas",
		"space":      "private",
		"visibility": "private",
		"tags":       []string{"architecture"},
	})
	if err != nil {
		t.Fatalf("marshal create payload: %v", err)
	}

	createRec := doReq(t, h, http.MethodPost, "/api/notes", aliceHeaders(), string(createPayload))
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/notes canvas = %d, want 201: %s", createRec.Code, createRec.Body.String())
	}

	var created noteResponse
	if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode created canvas note: %v", err)
	}
	if created.Note.Kind != "canvas" {
		t.Fatalf("created kind = %q, want %q", created.Note.Kind, "canvas")
	}
	if created.Note.Body != initialScene {
		t.Fatalf("created body = %q, want %q", created.Note.Body, initialScene)
	}

	// Simulate auto-save update with a freehand element and an embedded Note card.
	updatedScene := `{"type":"excalidraw","version":2,"source":"ollin-notes","elements":[{"id":"rect-1","type":"rectangle","x":120,"y":80,"width":240,"height":120,"customData":{"type":"ollin-note-card","ollinNoteId":"note-target-1","ollinNoteTitle":"Design Spec","ollinNoteKind":"document"}}],"appState":{"viewBackgroundColor":"#16181d"},"files":{}}`
	updatePayload, err := json.Marshal(map[string]any{
		"title": "System Architecture",
		"body":  updatedScene,
		"kind":  "canvas",
		"space": "private",
		"tags":  []string{"architecture"},
	})
	if err != nil {
		t.Fatalf("marshal update payload: %v", err)
	}

	updateRec := doReq(t, h, http.MethodPut, "/api/notes/"+created.Note.ID, aliceHeaders(), string(updatePayload))
	if updateRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/notes/%s = %d, want 200: %s", created.Note.ID, updateRec.Code, updateRec.Body.String())
	}

	// Reload via GET /api/notes/{id}
	getRec := doReq(t, h, http.MethodGet, "/api/notes/"+created.Note.ID, aliceHeaders(), "")
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET /api/notes/%s = %d, want 200: %s", created.Note.ID, getRec.Code, getRec.Body.String())
	}

	var reloaded noteResponse
	if err := json.Unmarshal(getRec.Body.Bytes(), &reloaded); err != nil {
		t.Fatalf("decode reloaded canvas note: %v", err)
	}
	if reloaded.Note.Body != updatedScene {
		t.Fatalf("reloaded body = %q, want %q", reloaded.Note.Body, updatedScene)
	}
	if !strings.Contains(reloaded.Note.Body, "ollin-note-card") {
		t.Fatalf("expected embedded note card metadata in reloaded body: %s", reloaded.Note.Body)
	}
	if len(reloaded.Note.Tags) != 1 || reloaded.Note.Tags[0] != "architecture" {
		t.Fatalf("unexpected tags after canvas JSON save: %v", reloaded.Note.Tags)
	}

	// Verify kind=canvas filter returns the canvas note.
	listRec := doReq(t, h, http.MethodGet, "/api/notes?kind=canvas", aliceHeaders(), "")
	if listRec.Code != http.StatusOK || !strings.Contains(listRec.Body.String(), created.Note.ID) {
		t.Fatalf("GET /api/notes?kind=canvas = %d: %s", listRec.Code, listRec.Body.String())
	}
}
