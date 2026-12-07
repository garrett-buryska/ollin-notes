package server_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
)

func TestDatabasesCRUDQueryAndPermissions(t *testing.T) {
	_, handler := setupTestEnv(t)

	aliceHeaders := map[string]string{
		"X-Ollin-Member-ID": aliceID,
		"X-Ollin-Username":  "alice",
		"X-Ollin-Role":      "member",
	}
	bobHeaders := map[string]string{
		"X-Ollin-Member-ID": bobID,
		"X-Ollin-Username":  "bob",
		"X-Ollin-Role":      "member",
	}

	// 1. Alice creates a target Projects Database Note (for Relation) and a Tasks Database Note.
	projRec := doReq(t, handler, http.MethodPost, "/api/notes", aliceHeaders,
		`{"title":"Projects DB","kind":"database","space":"household","visibility":"household_view"}`)
	if projRec.Code != http.StatusCreated {
		t.Fatalf("create projects db = %d, want 201: %s", projRec.Code, projRec.Body.String())
	}
	var projResp struct {
		Note struct {
			ID string `json:"id"`
		} `json:"note"`
	}
	_ = json.Unmarshal(projRec.Body.Bytes(), &projResp)

	projRowRec := doReq(t, handler, http.MethodPost, "/api/databases/"+projResp.Note.ID+"/rows", aliceHeaders,
		`{"title":"Kitchen Remodel","body":"# Kitchen Remodel\nFull spec."}`)
	if projRowRec.Code != http.StatusCreated {
		t.Fatalf("create project row = %d, want 201: %s", projRowRec.Code, projRowRec.Body.String())
	}
	var projRowResp struct {
		Row struct {
			ID string `json:"id"`
		} `json:"row"`
	}
	_ = json.Unmarshal(projRowRec.Body.Bytes(), &projRowResp)

	tasksRec := doReq(t, handler, http.MethodPost, "/api/notes", aliceHeaders,
		`{"title":"Tasks DB","kind":"database","space":"household","visibility":"household_view"}`)
	if tasksRec.Code != http.StatusCreated {
		t.Fatalf("create tasks db = %d, want 201: %s", tasksRec.Code, tasksRec.Body.String())
	}
	var tasksResp struct {
		Note struct {
			ID string `json:"id"`
		} `json:"note"`
	}
	_ = json.Unmarshal(tasksRec.Body.Bytes(), &tasksResp)
	dbID := tasksResp.Note.ID

	// 2. Verify default Table view was created.
	getRec := doReq(t, handler, http.MethodGet, "/api/databases/"+dbID, aliceHeaders, "")
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET /api/databases/%s = %d, want 200: %s", dbID, getRec.Code, getRec.Body.String())
	}
	var initialDB struct {
		Views []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
			Type string `json:"type"`
		} `json:"views"`
	}
	_ = json.Unmarshal(getRec.Body.Bytes(), &initialDB)
	if len(initialDB.Views) != 1 || initialDB.Views[0].Type != "table" {
		t.Fatalf("expected 1 default table view, got %+v", initialDB.Views)
	}

	// 3. Create typed properties (Select, Number, Multi-Select, Checkbox, Relation).
	createProp := func(payload string) string {
		rec := doReq(t, handler, http.MethodPost, "/api/databases/"+dbID+"/properties", aliceHeaders, payload)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create property = %d, want 201: %s", rec.Code, rec.Body.String())
		}
		var out struct {
			Property struct {
				ID string `json:"id"`
			} `json:"property"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out.Property.ID
	}

	statusPropID := createProp(`{"name":"Status","type":"select","options":{"choices":[{"id":"todo","label":"Todo","color":"stone"},{"id":"doing","label":"Doing","color":"amber"},{"id":"done","label":"Done","color":"emerald"}]}}`)
	pointsPropID := createProp(`{"name":"Points","type":"number"}`)
	tagsPropID := createProp(`{"name":"Labels","type":"multi_select","options":{"choices":[{"id":"urgent","label":"Urgent"},{"id":"home","label":"Home"}]}}`)
	donePropID := createProp(`{"name":"Archived","type":"checkbox"}`)
	relPropID := createProp(fmt.Sprintf(`{"name":"Project","type":"relation","options":{"target_database_id":%q}}`, projResp.Note.ID))

	// Bob (household_view) cannot mutate Alice's database properties.
	bobPropRec := doReq(t, handler, http.MethodPost, "/api/databases/"+dbID+"/properties", bobHeaders,
		`{"name":"Blocked","type":"text"}`)
	if bobPropRec.Code != http.StatusForbidden {
		t.Fatalf("Bob create property = %d, want 403", bobPropRec.Code)
	}

	// 4. Create 3 child row Notes with typed property values and rich bodies.
	createRow := func(title, body string, props map[string]any) string {
		payload, _ := json.Marshal(map[string]any{
			"title":      title,
			"body":       body,
			"properties": props,
		})
		rec := doReq(t, handler, http.MethodPost, "/api/databases/"+dbID+"/rows", aliceHeaders, string(payload))
		if rec.Code != http.StatusCreated {
			t.Fatalf("create row %s = %d, want 201: %s", title, rec.Code, rec.Body.String())
		}
		var out struct {
			Row struct {
				ID               string `json:"id"`
				ParentDatabaseID string `json:"parent_database_id"`
			} `json:"row"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		if out.Row.ParentDatabaseID != dbID {
			t.Fatalf("row parent_database_id = %q, want %q", out.Row.ParentDatabaseID, dbID)
		}
		return out.Row.ID
	}

	row1 := createRow("Paint walls", "Buy satin white", map[string]any{
		statusPropID: "Todo",
		pointsPropID: 5,
		tagsPropID:   []string{"Home"},
		donePropID:   false,
		relPropID:    []string{projRowResp.Row.ID},
	})
	row2 := createRow("Install lights", "Check dimmer switch", map[string]any{
		statusPropID: "Doing",
		pointsPropID: 8,
		tagsPropID:   []string{"Home", "Urgent"},
		donePropID:   false,
	})
	row3 := createRow("Order tiles", "Subway tile 3x6", map[string]any{
		statusPropID: "Done",
		pointsPropID: 2,
		tagsPropID:   []string{"Home"},
		donePropID:   true,
	})

	// 5. Verify child row is a full Note accessible via GET /api/notes/{rowId} and editable via PATCH /api/notes/{rowId}.
	rowNoteRec := doReq(t, handler, http.MethodGet, "/api/notes/"+row1, bobHeaders, "")
	if rowNoteRec.Code != http.StatusOK {
		t.Fatalf("GET row note = %d, want 200: %s", rowNoteRec.Code, rowNoteRec.Body.String())
	}
	editRowRec := doReq(t, handler, http.MethodPatch, "/api/notes/"+row1, aliceHeaders,
		`{"body":"# Paint walls\nUpdated rich body."}`)
	if editRowRec.Code != http.StatusOK {
		t.Fatalf("PATCH row note = %d, want 200: %s", editRowRec.Code, editRowRec.Body.String())
	}

	// 5b. Property PATCH & DELETE.
	tempPropID := createProp(`{"name":"Temp","type":"text"}`)
	patchPropRec := doReq(t, handler, http.MethodPatch, "/api/databases/"+dbID+"/properties/"+tempPropID, aliceHeaders,
		`{"name":"Temporary"}`)
	if patchPropRec.Code != http.StatusOK {
		t.Fatalf("PATCH property = %d, want 200: %s", patchPropRec.Code, patchPropRec.Body.String())
	}
	delPropRec := doReq(t, handler, http.MethodDelete, "/api/databases/"+dbID+"/properties/"+tempPropID, aliceHeaders, "")
	if delPropRec.Code != http.StatusOK {
		t.Fatalf("DELETE property = %d, want 200: %s", delPropRec.Code, delPropRec.Body.String())
	}

	// 6. Save a Kanban view with multi-filter, multi-sort, and grouping by Status.
	viewPayload, _ := json.Marshal(map[string]any{
		"name": "Board",
		"type": "kanban",
		"config": map[string]any{
			"group_by": statusPropID,
			"filters": []map[string]any{
				{"property_id": donePropID, "operator": "equals", "value": false},
				{"property_id": pointsPropID, "operator": "gte", "value": 5},
			},
			"sorts": []map[string]any{
				{"property_id": pointsPropID, "direction": "desc"},
				{"property_id": "title", "direction": "asc"},
			},
		},
	})
	viewRec := doReq(t, handler, http.MethodPost, "/api/databases/"+dbID+"/views", aliceHeaders, string(viewPayload))
	if viewRec.Code != http.StatusCreated {
		t.Fatalf("create kanban view = %d, want 201: %s", viewRec.Code, viewRec.Body.String())
	}
	var viewOut struct {
		View struct {
			ID string `json:"id"`
		} `json:"view"`
	}
	_ = json.Unmarshal(viewRec.Body.Bytes(), &viewOut)

	// 7. Query using the saved Kanban view_id.
	queryRec := doReq(t, handler, http.MethodGet, "/api/databases/"+dbID+"?view_id="+viewOut.View.ID, bobHeaders, "")
	if queryRec.Code != http.StatusOK {
		t.Fatalf("GET database with view_id = %d, want 200: %s", queryRec.Code, queryRec.Body.String())
	}
	var queryOut struct {
		Rows []struct {
			ID    string `json:"id"`
			Title string `json:"title"`
		} `json:"rows"`
		Groups []struct {
			Key   string `json:"key"`
			Label string `json:"label"`
			Rows  []struct {
				ID string `json:"id"`
			} `json:"rows"`
		} `json:"groups"`
	}
	_ = json.Unmarshal(queryRec.Body.Bytes(), &queryOut)

	// row3 is archived=true and points=2, so only row2 (8 pts) then row1 (5 pts) remain.
	if len(queryOut.Rows) != 2 || queryOut.Rows[0].ID != row2 || queryOut.Rows[1].ID != row1 {
		t.Fatalf("expected filtered+sorted rows [%s, %s], got %+v", row2, row1, queryOut.Rows)
	}
	if len(queryOut.Groups) != 3 {
		t.Fatalf("expected 3 status groups (Todo, Doing, Done), got %d", len(queryOut.Groups))
	}

	// 8. Kanban status update: move row1 from Todo -> Doing.
	patchPayload, _ := json.Marshal(map[string]any{
		"properties": map[string]any{
			statusPropID: "Doing",
		},
	})
	patchRec := doReq(t, handler, http.MethodPatch, "/api/databases/"+dbID+"/rows/"+row1+"/properties", aliceHeaders, string(patchPayload))
	if patchRec.Code != http.StatusOK {
		t.Fatalf("PATCH row properties = %d, want 200: %s", patchRec.Code, patchRec.Body.String())
	}

	// 9. POST /api/databases/{id}/query with explicit multi-filter + multi-sort + group_by.
	postQueryRec := doReq(t, handler, http.MethodPost, "/api/databases/"+dbID+"/query", bobHeaders,
		fmt.Sprintf(`{"filters":[{"property_id":%q,"operator":"equals","value":"Doing"}],"sorts":[{"property_id":"title","direction":"asc"}],"group_by":%q}`, statusPropID, statusPropID))
	if postQueryRec.Code != http.StatusOK {
		t.Fatalf("POST /query = %d, want 200: %s", postQueryRec.Code, postQueryRec.Body.String())
	}

	// 10. Soft-delete row3 via DELETE /api/databases/{id}/rows/{rowId}.
	delRec := doReq(t, handler, http.MethodDelete, "/api/databases/"+dbID+"/rows/"+row3, aliceHeaders, "")
	if delRec.Code != http.StatusOK {
		t.Fatalf("DELETE row = %d, want 200: %s", delRec.Code, delRec.Body.String())
	}
}
