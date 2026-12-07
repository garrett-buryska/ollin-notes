package server_test

import (
	"encoding/json"
	"net/http"
	"testing"
)

type appearanceResponse struct {
	Appearance struct {
		MemberID        string            `json:"member_id"`
		ThemeID         string            `json:"theme_id"`
		CustomTokens    map[string]string `json:"custom_tokens"`
		PaperTexture    string            `json:"paper_texture"`
		CornerRadius    string            `json:"corner_radius"`
		FontPairing     string            `json:"font_pairing"`
		FontSizePx      int               `json:"font_size_px"`
		LineHeight      float64           `json:"line_height"`
		PageWidth       string            `json:"page_width"`
		WorkspaceLayout string            `json:"workspace_layout"`
		LayoutState     struct {
			OpenTabs         []string `json:"open_tabs"`
			ActiveTab        string   `json:"active_tab"`
			SplitNoteID      string   `json:"split_note_id"`
			SidebarCollapsed bool     `json:"sidebar_collapsed"`
			InspectorOpen    bool     `json:"inspector_open"`
		} `json:"layout_state"`
	} `json:"appearance"`
}

func TestAppearanceAuthRequired(t *testing.T) {
	_, h := setupTestEnv(t)

	rec := doReq(t, h, http.MethodGet, "/api/appearance", nil, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated GET /api/appearance, got %d", rec.Code)
	}

	rec = doReq(t, h, http.MethodPut, "/api/appearance", nil, `{"theme_id":"nocturne-studio"}`)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated PUT /api/appearance, got %d", rec.Code)
	}
}

func TestAppearanceDefaultsAndPerMemberIsolation(t *testing.T) {
	_, h := setupTestEnv(t)

	// Alice gets default profile.
	rec := doReq(t, h, http.MethodGet, "/api/appearance", aliceHeaders(), "")
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for Alice GET /api/appearance, got %d: %s", rec.Code, rec.Body.String())
	}
	var aliceResp appearanceResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &aliceResp); err != nil {
		t.Fatalf("decode alice appearance: %v", err)
	}
	if aliceResp.Appearance.ThemeID != "vellum-paper" {
		t.Fatalf("expected default theme vellum-paper, got %q", aliceResp.Appearance.ThemeID)
	}
	if aliceResp.Appearance.FontSizePx != 16 {
		t.Fatalf("expected default font_size_px 16, got %d", aliceResp.Appearance.FontSizePx)
	}

	// Alice updates her appearance profile.
	updateBody := `{
		"theme_id": "nocturne-studio",
		"custom_tokens": {"accent": "#d4a373", "surface": "#1a1c23"},
		"paper_texture": "dot-grid",
		"corner_radius": "rounded",
		"font_pairing": "editorial",
		"font_size_px": 18,
		"line_height": 1.75,
		"page_width": "wide",
		"workspace_layout": "split-tabs",
		"layout_state": {"open_tabs": ["n1", "n2"], "active_tab": "n1", "split_note_id": "n2", "inspector_open": false}
	}`
	rec = doReq(t, h, http.MethodPut, "/api/appearance", aliceHeaders(), updateBody)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for Alice PUT /api/appearance, got %d: %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &aliceResp); err != nil {
		t.Fatalf("decode updated alice appearance: %v", err)
	}
	if aliceResp.Appearance.ThemeID != "nocturne-studio" ||
		aliceResp.Appearance.PaperTexture != "dot-grid" ||
		aliceResp.Appearance.CornerRadius != "rounded" ||
		aliceResp.Appearance.FontPairing != "editorial" ||
		aliceResp.Appearance.FontSizePx != 18 ||
		aliceResp.Appearance.PageWidth != "wide" ||
		aliceResp.Appearance.WorkspaceLayout != "split-tabs" ||
		len(aliceResp.Appearance.LayoutState.OpenTabs) != 2 ||
		aliceResp.Appearance.LayoutState.SplitNoteID != "n2" ||
		aliceResp.Appearance.CustomTokens["accent"] != "#d4a373" {
		t.Fatalf("unexpected updated appearance: %+v", aliceResp.Appearance)
	}

	// Bob still gets defaults (per-member isolation).
	rec = doReq(t, h, http.MethodGet, "/api/appearance", bobHeaders(), "")
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for Bob GET /api/appearance, got %d", rec.Code)
	}
	var bobResp appearanceResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &bobResp); err != nil {
		t.Fatalf("decode bob appearance: %v", err)
	}
	if bobResp.Appearance.ThemeID != "vellum-paper" || bobResp.Appearance.FontSizePx != 16 {
		t.Fatalf("expected Bob to have default appearance, got %+v", bobResp.Appearance)
	}
}

func TestAppearanceValidation(t *testing.T) {
	_, h := setupTestEnv(t)

	cases := []struct {
		name string
		body string
	}{
		{"invalid theme", `{"theme_id":"neon-cyberpunk"}`},
		{"invalid paper texture", `{"paper_texture":"marble"}`},
		{"invalid corner radius", `{"corner_radius":"pill"}`},
		{"invalid font pairing", `{"font_pairing":"comic-sans"}`},
		{"font size too small", `{"font_size_px":9}`},
		{"font size too large", `{"font_size_px":30}`},
		{"line height too small", `{"line_height":0.9}`},
		{"line height too large", `{"line_height":3.0}`},
		{"invalid page width", `{"page_width":"ultrawide"}`},
		{"invalid workspace layout", `{"workspace_layout":"mosaic"}`},
		{"too many open tabs", `{"layout_state":{"open_tabs":["1","2","3","4","5","6","7","8","9","10","11","12","13","14","15","16","17","18","19","20","21"]}}`},
		{"invalid custom token key", `{"custom_tokens":{"unknown":"#ffffff"}}`},
		{"invalid custom token hex", `{"custom_tokens":{"accent":"red"}}`},
		{"invalid json", `{`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := doReq(t, h, http.MethodPut, "/api/appearance", aliceHeaders(), tc.body)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("expected 400 for %s, got %d: %s", tc.name, rec.Code, rec.Body.String())
			}
		})
	}
}
