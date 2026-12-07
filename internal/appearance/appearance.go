package appearance

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var hexColorPattern = regexp.MustCompile(`^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$`)

var validThemes = map[string]bool{
	"vellum-paper":    true,
	"ink-linen":       true,
	"sage-herbarium":  true,
	"nocturne-studio": true,
	"warm-espresso":   true,
	"nordic-chalk":    true,
	"midnight-velvet": true,
	"custom":          true,
}

var validPaperTextures = map[string]bool{
	"blank":        true,
	"dot-grid":     true,
	"ruled":        true,
	"subtle-grain": true,
}

var validCornerRadii = map[string]bool{
	"sharp":   true,
	"soft":    true,
	"rounded": true,
}

var validFontPairings = map[string]bool{
	"literary":     true,
	"editorial":    true,
	"atelier-mono": true,
	"modern-sans":  true,
}

var validPageWidths = map[string]bool{
	"compact":  true,
	"standard": true,
	"wide":     true,
	"full":     true,
}

var validWorkspaceLayouts = map[string]bool{
	"atelier-3pane": true,
	"focus-zen":     true,
	"split-tabs":    true,
	"card-gallery":  true,
}

var validCustomTokenKeys = map[string]bool{
	"accent":  true,
	"surface": true,
	"canvas":  true,
}

// LayoutState stores per-member open-pane and tab preferences.
type LayoutState struct {
	OpenTabs         []string `json:"open_tabs,omitempty"`
	ActiveTab        string   `json:"active_tab,omitempty"`
	SplitNoteID      string   `json:"split_note_id,omitempty"`
	SidebarCollapsed bool     `json:"sidebar_collapsed,omitempty"`
	InspectorOpen    bool     `json:"inspector_open,omitempty"`
}

// Profile represents a member's persisted Appearance Profile.
type Profile struct {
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
	LayoutState     LayoutState       `json:"layout_state"`
	UpdatedAt       time.Time         `json:"updated_at"`
}

// DefaultProfile returns the baseline Literary / Atelier Appearance Profile for a member.
func DefaultProfile(memberID string) Profile {
	return Profile{
		MemberID:        memberID,
		ThemeID:         "vellum-paper",
		CustomTokens:    map[string]string{},
		PaperTexture:    "blank",
		CornerRadius:    "soft",
		FontPairing:     "literary",
		FontSizePx:      16,
		LineHeight:      1.65,
		PageWidth:       "standard",
		WorkspaceLayout: "atelier-3pane",
		LayoutState:     LayoutState{InspectorOpen: true},
		UpdatedAt:       time.Now().UTC(),
	}
}

type updateInput struct {
	ThemeID         *string           `json:"theme_id"`
	CustomTokens    map[string]string `json:"custom_tokens"`
	PaperTexture    *string           `json:"paper_texture"`
	CornerRadius    *string           `json:"corner_radius"`
	FontPairing     *string           `json:"font_pairing"`
	FontSizePx      *int              `json:"font_size_px"`
	LineHeight      *float64          `json:"line_height"`
	PageWidth       *string           `json:"page_width"`
	WorkspaceLayout *string           `json:"workspace_layout"`
	LayoutState     *LayoutState      `json:"layout_state"`
}

// Handler serves /api/appearance endpoints.
type Handler struct {
	pool *pgxpool.Pool
}

// NewHandler constructs an appearance Handler.
func NewHandler(pool *pgxpool.Pool) *Handler {
	return &Handler{pool: pool}
}

func (h *Handler) loadProfile(ctx context.Context, memberID string) (Profile, error) {
	var p Profile
	var rawTokens []byte
	var rawLayoutState []byte
	err := h.pool.QueryRow(ctx, `
		SELECT member_id::text, theme_id, custom_tokens, paper_texture, corner_radius,
		       font_pairing, font_size_px, line_height::double precision, page_width,
		       workspace_layout, layout_state, updated_at
		FROM appearance_profiles
		WHERE member_id = $1::uuid
	`, memberID).Scan(
		&p.MemberID,
		&p.ThemeID,
		&rawTokens,
		&p.PaperTexture,
		&p.CornerRadius,
		&p.FontPairing,
		&p.FontSizePx,
		&p.LineHeight,
		&p.PageWidth,
		&p.WorkspaceLayout,
		&rawLayoutState,
		&p.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return DefaultProfile(memberID), nil
		}
		return Profile{}, err
	}
	p.CustomTokens = map[string]string{}
	if len(rawTokens) > 0 {
		_ = json.Unmarshal(rawTokens, &p.CustomTokens)
	}
	if p.CustomTokens == nil {
		p.CustomTokens = map[string]string{}
	}
	if len(rawLayoutState) > 0 {
		_ = json.Unmarshal(rawLayoutState, &p.LayoutState)
	}
	return p, nil
}

// Get handles GET /api/appearance.
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	profile, err := h.loadProfile(r.Context(), member.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load appearance profile")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"appearance": profile})
}

func applyEnumField(raw *string, allowed map[string]bool, fieldName string, target *string) string {
	if raw == nil {
		return ""
	}
	v := strings.TrimSpace(*raw)
	if !allowed[v] {
		return "invalid " + fieldName
	}
	*target = v
	return ""
}

// Update handles PUT and PATCH /api/appearance.
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}

	var in updateInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	current, err := h.loadProfile(r.Context(), member.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load appearance profile")
		return
	}

	enumChecks := []struct {
		raw     *string
		allowed map[string]bool
		name    string
		target  *string
	}{
		{in.ThemeID, validThemes, "theme_id", &current.ThemeID},
		{in.PaperTexture, validPaperTextures, "paper_texture", &current.PaperTexture},
		{in.CornerRadius, validCornerRadii, "corner_radius", &current.CornerRadius},
		{in.FontPairing, validFontPairings, "font_pairing", &current.FontPairing},
		{in.PageWidth, validPageWidths, "page_width", &current.PageWidth},
		{in.WorkspaceLayout, validWorkspaceLayouts, "workspace_layout", &current.WorkspaceLayout},
	}
	for _, chk := range enumChecks {
		if msg := applyEnumField(chk.raw, chk.allowed, chk.name, chk.target); msg != "" {
			httpx.WriteError(w, http.StatusBadRequest, msg)
			return
		}
	}

	if in.CustomTokens != nil {
		cleaned := make(map[string]string, len(in.CustomTokens))
		for k, v := range in.CustomTokens {
			key := strings.TrimSpace(k)
			if !validCustomTokenKeys[key] {
				httpx.WriteError(w, http.StatusBadRequest, "invalid custom_tokens key")
				return
			}
			val := strings.TrimSpace(v)
			if val == "" {
				continue
			}
			if !hexColorPattern.MatchString(val) {
				httpx.WriteError(w, http.StatusBadRequest, "custom_tokens values must be hex colors")
				return
			}
			cleaned[key] = strings.ToLower(val)
		}
		current.CustomTokens = cleaned
	}

	if in.FontSizePx != nil {
		if *in.FontSizePx < 13 || *in.FontSizePx > 22 {
			httpx.WriteError(w, http.StatusBadRequest, "font_size_px must be between 13 and 22")
			return
		}
		current.FontSizePx = *in.FontSizePx
	}

	if in.LineHeight != nil {
		if *in.LineHeight < 1.30 || *in.LineHeight > 2.10 {
			httpx.WriteError(w, http.StatusBadRequest, "line_height must be between 1.30 and 2.10")
			return
		}
		current.LineHeight = *in.LineHeight
	}

	if in.LayoutState != nil {
		if len(in.LayoutState.OpenTabs) > 20 {
			httpx.WriteError(w, http.StatusBadRequest, "layout_state.open_tabs cannot exceed 20 entries")
			return
		}
		seen := make(map[string]bool, len(in.LayoutState.OpenTabs))
		cleanedTabs := make([]string, 0, len(in.LayoutState.OpenTabs))
		for _, id := range in.LayoutState.OpenTabs {
			trimmed := strings.TrimSpace(id)
			if trimmed == "" || len(trimmed) > 128 || seen[trimmed] {
				continue
			}
			seen[trimmed] = true
			cleanedTabs = append(cleanedTabs, trimmed)
		}
		activeTab := strings.TrimSpace(in.LayoutState.ActiveTab)
		splitNoteID := strings.TrimSpace(in.LayoutState.SplitNoteID)
		if len(activeTab) > 128 || len(splitNoteID) > 128 {
			httpx.WriteError(w, http.StatusBadRequest, "layout_state note IDs are too long")
			return
		}
		current.LayoutState = LayoutState{
			OpenTabs:         cleanedTabs,
			ActiveTab:        activeTab,
			SplitNoteID:      splitNoteID,
			SidebarCollapsed: in.LayoutState.SidebarCollapsed,
			InspectorOpen:    in.LayoutState.InspectorOpen,
		}
	}

	tokensJSON, err := json.Marshal(current.CustomTokens)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to encode custom_tokens")
		return
	}
	layoutStateJSON, err := json.Marshal(current.LayoutState)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to encode layout_state")
		return
	}

	err = h.pool.QueryRow(r.Context(), `
		INSERT INTO appearance_profiles (
			member_id, theme_id, custom_tokens, paper_texture, corner_radius,
			font_pairing, font_size_px, line_height, page_width, workspace_layout, layout_state, updated_at
		) VALUES (
			$1::uuid, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, now()
		)
		ON CONFLICT (member_id) DO UPDATE SET
			theme_id = EXCLUDED.theme_id,
			custom_tokens = EXCLUDED.custom_tokens,
			paper_texture = EXCLUDED.paper_texture,
			corner_radius = EXCLUDED.corner_radius,
			font_pairing = EXCLUDED.font_pairing,
			font_size_px = EXCLUDED.font_size_px,
			line_height = EXCLUDED.line_height,
			page_width = EXCLUDED.page_width,
			workspace_layout = EXCLUDED.workspace_layout,
			layout_state = EXCLUDED.layout_state,
			updated_at = now()
		RETURNING updated_at
	`,
		member.ID,
		current.ThemeID,
		string(tokensJSON),
		current.PaperTexture,
		current.CornerRadius,
		current.FontPairing,
		current.FontSizePx,
		current.LineHeight,
		current.PageWidth,
		current.WorkspaceLayout,
		string(layoutStateJSON),
	).Scan(&current.UpdatedAt)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to save appearance profile")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"appearance": current})
}
