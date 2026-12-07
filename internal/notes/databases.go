package notes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/garrett-buryska/ollin-notes/internal/auth"
	"github.com/garrett-buryska/ollin-notes/internal/httpx"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// PropertyType enumerates the supported typed Database columns.
type PropertyType string

const (
	PropText        PropertyType = "text"
	PropNumber      PropertyType = "number"
	PropSelect      PropertyType = "select"
	PropMultiSelect PropertyType = "multi_select"
	PropDate        PropertyType = "date"
	PropCheckbox    PropertyType = "checkbox"
	PropURL         PropertyType = "url"
	PropPerson      PropertyType = "person"
	PropRelation    PropertyType = "relation"
)

// ViewType enumerates the 4 switchable Database view layouts.
type ViewType string

const (
	ViewTable   ViewType = "table"
	ViewKanban  ViewType = "kanban"
	ViewGallery ViewType = "gallery"
	ViewList    ViewType = "list"
)

// DatabaseProperty defines a typed column in a Database Note.
type DatabaseProperty struct {
	ID         string          `json:"id"`
	DatabaseID string          `json:"database_id"`
	Name       string          `json:"name"`
	Type       PropertyType    `json:"type"`
	Options    json.RawMessage `json:"options"`
	SortOrder  int             `json:"sort_order"`
	CreatedAt  time.Time       `json:"created_at"`
	UpdatedAt  time.Time       `json:"updated_at"`
}

// DatabaseFilter represents a single filter rule in a Database view or query.
type DatabaseFilter struct {
	PropertyID string `json:"property_id"`
	Operator   string `json:"operator"`
	Value      any    `json:"value,omitempty"`
}

// DatabaseSort represents a single sort rule in a Database view or query.
type DatabaseSort struct {
	PropertyID string `json:"property_id"`
	Direction  string `json:"direction"`
}

// DatabaseViewConfig stores filters, sorts, and grouping for a DatabaseView.
type DatabaseViewConfig struct {
	Filters []DatabaseFilter `json:"filters,omitempty"`
	Sorts   []DatabaseSort   `json:"sorts,omitempty"`
	GroupBy string           `json:"group_by,omitempty"`
}

// DatabaseView stores a saved view configuration for a Database Note.
type DatabaseView struct {
	ID         string             `json:"id"`
	DatabaseID string             `json:"database_id"`
	Name       string             `json:"name"`
	Type       ViewType           `json:"type"`
	Config     DatabaseViewConfig `json:"config"`
	SortOrder  int                `json:"sort_order"`
	CreatedAt  time.Time          `json:"created_at"`
	UpdatedAt  time.Time          `json:"updated_at"`
}

// DatabaseRow is a child Note (parent_database_id) enriched with its typed cell values.
type DatabaseRow struct {
	Note
	Properties map[string]any `json:"properties"`
}

// DatabaseGroup represents a group of DatabaseRows when group_by is active.
type DatabaseGroup struct {
	Key   string        `json:"key"`
	Label string        `json:"label"`
	Rows  []DatabaseRow `json:"rows"`
}

type selectChoice struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Color string `json:"color,omitempty"`
}

type propertyOptions struct {
	Choices          []selectChoice `json:"choices,omitempty"`
	TargetDatabaseID string         `json:"target_database_id,omitempty"`
}

func parsePropertyType(raw string) (PropertyType, bool) {
	switch PropertyType(strings.TrimSpace(raw)) {
	case PropText, PropNumber, PropSelect, PropMultiSelect, PropDate, PropCheckbox, PropURL, PropPerson, PropRelation:
		return PropertyType(strings.TrimSpace(raw)), true
	default:
		return "", false
	}
}

func parseViewType(raw string) (ViewType, bool) {
	switch ViewType(strings.TrimSpace(raw)) {
	case ViewTable, ViewKanban, ViewGallery, ViewList:
		return ViewType(strings.TrimSpace(raw)), true
	default:
		return "", false
	}
}

func canEditNote(n Note, member auth.Member) bool {
	return n.OwnerID == member.ID || n.Visibility == VisibilityHouseholdEdit
}

func decodeJSON(r *http.Request, dst any) error {
	return json.NewDecoder(r.Body).Decode(dst)
}

func (h *Handler) fetchAccessibleDatabase(w http.ResponseWriter, r *http.Request, member auth.Member, requireEdit bool) (Note, bool) {
	dbID := r.PathValue("id")
	existing, err := h.fetchNoteByID(r.Context(), dbID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && existing.OwnerID != member.ID && existing.Visibility == VisibilityPrivate) {
		httpx.WriteError(w, http.StatusNotFound, "database not found")
		return Note{}, false
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return Note{}, false
	}
	if existing.Kind != KindDatabase {
		httpx.WriteError(w, http.StatusBadRequest, "note is not a database")
		return Note{}, false
	}
	if requireEdit && !canEditNote(existing, member) {
		httpx.WriteError(w, http.StatusForbidden, "forbidden")
		return Note{}, false
	}
	return existing, true
}

func scanDatabaseProperty(scanner interface{ Scan(...any) error }) (DatabaseProperty, error) {
	var p DatabaseProperty
	var propType string
	if err := scanner.Scan(&p.ID, &p.DatabaseID, &p.Name, &propType, &p.Options, &p.SortOrder, &p.CreatedAt, &p.UpdatedAt); err != nil {
		return DatabaseProperty{}, err
	}
	p.Type = PropertyType(propType)
	if len(p.Options) == 0 {
		p.Options = json.RawMessage(`{}`)
	}
	return p, nil
}

func scanDatabaseView(scanner interface{ Scan(...any) error }) (DatabaseView, error) {
	var v DatabaseView
	var viewType string
	var rawCfg []byte
	if err := scanner.Scan(&v.ID, &v.DatabaseID, &v.Name, &viewType, &rawCfg, &v.SortOrder, &v.CreatedAt, &v.UpdatedAt); err != nil {
		return DatabaseView{}, err
	}
	v.Type = ViewType(viewType)
	if len(rawCfg) > 0 {
		_ = json.Unmarshal(rawCfg, &v.Config)
	}
	return v, nil
}

func (h *Handler) listDatabaseProperties(ctx context.Context, databaseID string) ([]DatabaseProperty, error) {
	rows, err := h.pool.Query(ctx, `
		SELECT id::text, database_id::text, name, type, options, sort_order, created_at, updated_at
		FROM database_properties
		WHERE database_id = $1
		ORDER BY sort_order ASC, created_at ASC
	`, databaseID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	props := make([]DatabaseProperty, 0)
	for rows.Next() {
		p, err := scanDatabaseProperty(rows)
		if err != nil {
			return nil, err
		}
		props = append(props, p)
	}
	return props, rows.Err()
}

func (h *Handler) listDatabaseViews(ctx context.Context, databaseID string) ([]DatabaseView, error) {
	rows, err := h.pool.Query(ctx, `
		SELECT id::text, database_id::text, name, type, config, sort_order, created_at, updated_at
		FROM database_views
		WHERE database_id = $1
		ORDER BY sort_order ASC, created_at ASC
	`, databaseID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	views := make([]DatabaseView, 0)
	for rows.Next() {
		v, err := scanDatabaseView(rows)
		if err != nil {
			return nil, err
		}
		views = append(views, v)
	}
	return views, rows.Err()
}

func (h *Handler) listDatabaseRows(ctx context.Context, databaseID string) ([]DatabaseRow, error) {
	noteRows, err := h.pool.Query(ctx, `
		SELECT `+noteSelectColumns+`
		FROM notes
		WHERE parent_database_id = $1
		  AND deleted_at IS NULL
		ORDER BY created_at ASC
	`, databaseID)
	if err != nil {
		return nil, err
	}
	defer noteRows.Close()

	notesList := make([]Note, 0)
	for noteRows.Next() {
		n, err := scanNote(noteRows)
		if err != nil {
			return nil, err
		}
		notesList = append(notesList, n)
	}
	if err := noteRows.Err(); err != nil {
		return nil, err
	}
	h.enrichUsernames(ctx, notesList)

	valMap := make(map[string]map[string]any, len(notesList))
	if len(notesList) > 0 {
		valRows, err := h.pool.Query(ctx, `
			SELECT v.note_id::text, v.property_id::text, v.value
			FROM database_property_values v
			JOIN notes n ON n.id = v.note_id
			WHERE n.parent_database_id = $1
			  AND n.deleted_at IS NULL
		`, databaseID)
		if err != nil {
			return nil, err
		}
		defer valRows.Close()

		for valRows.Next() {
			var noteID, propID string
			var rawVal []byte
			if err := valRows.Scan(&noteID, &propID, &rawVal); err != nil {
				return nil, err
			}
			var decoded any
			if len(rawVal) > 0 {
				_ = json.Unmarshal(rawVal, &decoded)
			}
			if decoded == nil {
				continue
			}
			if valMap[noteID] == nil {
				valMap[noteID] = make(map[string]any)
			}
			valMap[noteID][propID] = decoded
		}
		if err := valRows.Err(); err != nil {
			return nil, err
		}
	}

	out := make([]DatabaseRow, 0, len(notesList))
	for _, n := range notesList {
		props := valMap[n.ID]
		if props == nil {
			props = map[string]any{}
		}
		out = append(out, DatabaseRow{
			Note:       n,
			Properties: props,
		})
	}
	return out, nil
}

// GetDatabase returns a Database Note with its properties, views, and filtered/sorted/grouped rows.
func (h *Handler) GetDatabase(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, false)
	if !ok {
		return
	}

	viewID := strings.TrimSpace(r.URL.Query().Get("view_id"))
	var filters []DatabaseFilter
	var sorts []DatabaseSort
	groupBy := strings.TrimSpace(r.URL.Query().Get("group_by"))

	hasExplicitFilters := false
	if rawFilters := strings.TrimSpace(r.URL.Query().Get("filters")); rawFilters != "" {
		if err := json.Unmarshal([]byte(rawFilters), &filters); err != nil {
			httpx.WriteError(w, http.StatusBadRequest, "invalid filters")
			return
		}
		hasExplicitFilters = true
	}
	hasExplicitSorts := false
	if rawSorts := strings.TrimSpace(r.URL.Query().Get("sorts")); rawSorts != "" {
		if err := json.Unmarshal([]byte(rawSorts), &sorts); err != nil {
			httpx.WriteError(w, http.StatusBadRequest, "invalid sorts")
			return
		}
		hasExplicitSorts = true
	}

	h.respondDatabaseQuery(w, r, dbNote, viewID, filters, sorts, groupBy, hasExplicitFilters, hasExplicitSorts)
}

// QueryDatabase executes a structured query (filters, sorts, group_by, or view_id) against a Database Note.
func (h *Handler) QueryDatabase(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, false)
	if !ok {
		return
	}

	var req struct {
		ViewID  string           `json:"view_id"`
		Filters []DatabaseFilter `json:"filters"`
		Sorts   []DatabaseSort   `json:"sorts"`
		GroupBy string           `json:"group_by"`
	}
	if err := decodeJSON(r, &req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	h.respondDatabaseQuery(
		w, r, dbNote,
		strings.TrimSpace(req.ViewID),
		req.Filters,
		req.Sorts,
		strings.TrimSpace(req.GroupBy),
		req.Filters != nil,
		req.Sorts != nil,
	)
}

func (h *Handler) respondDatabaseQuery(
	w http.ResponseWriter,
	r *http.Request,
	dbNote Note,
	viewID string,
	filters []DatabaseFilter,
	sorts []DatabaseSort,
	groupBy string,
	hasExplicitFilters bool,
	hasExplicitSorts bool,
) {
	props, err := h.listDatabaseProperties(r.Context(), dbNote.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load properties")
		return
	}
	views, err := h.listDatabaseViews(r.Context(), dbNote.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load views")
		return
	}
	rows, err := h.listDatabaseRows(r.Context(), dbNote.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load rows")
		return
	}

	if viewID != "" {
		for _, v := range views {
			if v.ID == viewID {
				if !hasExplicitFilters {
					filters = v.Config.Filters
				}
				if !hasExplicitSorts {
					sorts = v.Config.Sorts
				}
				if groupBy == "" {
					groupBy = v.Config.GroupBy
				}
				break
			}
		}
	}

	propsByID := make(map[string]DatabaseProperty, len(props))
	for _, p := range props {
		propsByID[p.ID] = p
	}

	filtered := applyDatabaseFilters(rows, propsByID, filters)
	applyDatabaseSorts(filtered, propsByID, sorts)

	var groups []DatabaseGroup
	if groupBy != "" {
		groups = buildDatabaseGroups(filtered, propsByID, groupBy)
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"database":   dbNote,
		"properties": props,
		"views":      views,
		"rows":       filtered,
		"groups":     groups,
	})
}

// CreateDatabaseProperty adds a typed property column to a Database Note.
func (h *Handler) CreateDatabaseProperty(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}

	var req struct {
		Name      string          `json:"name"`
		Type      string          `json:"type"`
		Options   json.RawMessage `json:"options"`
		SortOrder *int            `json:"sort_order"`
	}
	if err := decodeJSON(r, &req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		httpx.WriteError(w, http.StatusBadRequest, "name is required")
		return
	}
	propType, valid := parsePropertyType(req.Type)
	if !valid {
		httpx.WriteError(w, http.StatusBadRequest, "invalid property type")
		return
	}
	opts := req.Options
	if len(opts) == 0 {
		opts = json.RawMessage(`{}`)
	}
	sortOrder := 0
	if req.SortOrder != nil {
		sortOrder = *req.SortOrder
	} else {
		_ = h.pool.QueryRow(r.Context(), `SELECT COALESCE(MAX(sort_order) + 1, 0) FROM database_properties WHERE database_id = $1`, dbNote.ID).Scan(&sortOrder)
	}

	var prop DatabaseProperty
	var outType string
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO database_properties (database_id, name, type, options, sort_order)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id::text, database_id::text, name, type, options, sort_order, created_at, updated_at
	`, dbNote.ID, name, string(propType), opts, sortOrder).Scan(
		&prop.ID, &prop.DatabaseID, &prop.Name, &outType, &prop.Options, &prop.SortOrder, &prop.CreatedAt, &prop.UpdatedAt,
	)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to create property")
		return
	}
	prop.Type = PropertyType(outType)
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"property": prop})
}

// UpdateDatabaseProperty updates a property's name, type, options, or sort_order.
func (h *Handler) UpdateDatabaseProperty(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}
	propID, err := uuid.Parse(r.PathValue("propId"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "property not found")
		return
	}

	var req struct {
		Name      *string         `json:"name"`
		Type      *string         `json:"type"`
		Options   json.RawMessage `json:"options"`
		SortOrder *int            `json:"sort_order"`
	}
	if err := decodeJSON(r, &req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	var existing DatabaseProperty
	var existingType string
	err = h.pool.QueryRow(r.Context(), `
		SELECT id::text, database_id::text, name, type, options, sort_order, created_at, updated_at
		FROM database_properties
		WHERE id = $1 AND database_id = $2
	`, propID, dbNote.ID).Scan(
		&existing.ID, &existing.DatabaseID, &existing.Name, &existingType, &existing.Options, &existing.SortOrder, &existing.CreatedAt, &existing.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.WriteError(w, http.StatusNotFound, "property not found")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	existing.Type = PropertyType(existingType)

	if req.Name != nil {
		trimmed := strings.TrimSpace(*req.Name)
		if trimmed == "" {
			httpx.WriteError(w, http.StatusBadRequest, "name cannot be empty")
			return
		}
		existing.Name = trimmed
	}
	if req.Type != nil {
		parsed, valid := parsePropertyType(*req.Type)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid property type")
			return
		}
		existing.Type = parsed
	}
	if len(req.Options) > 0 {
		existing.Options = req.Options
	}
	if req.SortOrder != nil {
		existing.SortOrder = *req.SortOrder
	}

	var out DatabaseProperty
	var outType string
	err = h.pool.QueryRow(r.Context(), `
		UPDATE database_properties
		SET name = $3, type = $4, options = $5, sort_order = $6, updated_at = now()
		WHERE id = $1 AND database_id = $2
		RETURNING id::text, database_id::text, name, type, options, sort_order, created_at, updated_at
	`, propID, dbNote.ID, existing.Name, string(existing.Type), existing.Options, existing.SortOrder).Scan(
		&out.ID, &out.DatabaseID, &out.Name, &outType, &out.Options, &out.SortOrder, &out.CreatedAt, &out.UpdatedAt,
	)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to update property")
		return
	}
	out.Type = PropertyType(outType)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"property": out})
}

// DeleteDatabaseProperty removes a property column and its cell values.
func (h *Handler) DeleteDatabaseProperty(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}
	propID, err := uuid.Parse(r.PathValue("propId"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "property not found")
		return
	}
	res, err := h.pool.Exec(r.Context(), `DELETE FROM database_properties WHERE id = $1 AND database_id = $2`, propID, dbNote.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to delete property")
		return
	}
	if res.RowsAffected() == 0 {
		httpx.WriteError(w, http.StatusNotFound, "property not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// CreateDatabaseView creates a saved view (Table, Kanban, Gallery, List) on a Database Note.
func (h *Handler) CreateDatabaseView(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}

	var req struct {
		Name      string             `json:"name"`
		Type      string             `json:"type"`
		Config    DatabaseViewConfig `json:"config"`
		SortOrder *int               `json:"sort_order"`
	}
	if err := decodeJSON(r, &req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		httpx.WriteError(w, http.StatusBadRequest, "name is required")
		return
	}
	viewType, valid := parseViewType(req.Type)
	if !valid {
		httpx.WriteError(w, http.StatusBadRequest, "invalid view type")
		return
	}
	cfgBytes, _ := json.Marshal(req.Config)
	sortOrder := 0
	if req.SortOrder != nil {
		sortOrder = *req.SortOrder
	} else {
		_ = h.pool.QueryRow(r.Context(), `SELECT COALESCE(MAX(sort_order) + 1, 0) FROM database_views WHERE database_id = $1`, dbNote.ID).Scan(&sortOrder)
	}

	var v DatabaseView
	var outType string
	var outCfg []byte
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO database_views (database_id, name, type, config, sort_order)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id::text, database_id::text, name, type, config, sort_order, created_at, updated_at
	`, dbNote.ID, name, string(viewType), cfgBytes, sortOrder).Scan(
		&v.ID, &v.DatabaseID, &v.Name, &outType, &outCfg, &v.SortOrder, &v.CreatedAt, &v.UpdatedAt,
	)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to create view")
		return
	}
	v.Type = ViewType(outType)
	_ = json.Unmarshal(outCfg, &v.Config)
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"view": v})
}

// UpdateDatabaseView updates a saved view's name, type, config (filters/sorts/grouping), or sort_order.
func (h *Handler) UpdateDatabaseView(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}
	viewID, err := uuid.Parse(r.PathValue("viewId"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "view not found")
		return
	}

	var req struct {
		Name      *string             `json:"name"`
		Type      *string             `json:"type"`
		Config    *DatabaseViewConfig `json:"config"`
		SortOrder *int                `json:"sort_order"`
	}
	if err := decodeJSON(r, &req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	var existing DatabaseView
	var existingType string
	var rawCfg []byte
	err = h.pool.QueryRow(r.Context(), `
		SELECT id::text, database_id::text, name, type, config, sort_order, created_at, updated_at
		FROM database_views
		WHERE id = $1 AND database_id = $2
	`, viewID, dbNote.ID).Scan(
		&existing.ID, &existing.DatabaseID, &existing.Name, &existingType, &rawCfg, &existing.SortOrder, &existing.CreatedAt, &existing.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.WriteError(w, http.StatusNotFound, "view not found")
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	existing.Type = ViewType(existingType)
	_ = json.Unmarshal(rawCfg, &existing.Config)

	if req.Name != nil {
		trimmed := strings.TrimSpace(*req.Name)
		if trimmed == "" {
			httpx.WriteError(w, http.StatusBadRequest, "name cannot be empty")
			return
		}
		existing.Name = trimmed
	}
	if req.Type != nil {
		parsed, valid := parseViewType(*req.Type)
		if !valid {
			httpx.WriteError(w, http.StatusBadRequest, "invalid view type")
			return
		}
		existing.Type = parsed
	}
	if req.Config != nil {
		existing.Config = *req.Config
	}
	if req.SortOrder != nil {
		existing.SortOrder = *req.SortOrder
	}

	cfgBytes, _ := json.Marshal(existing.Config)
	var out DatabaseView
	var outType string
	var outCfg []byte
	err = h.pool.QueryRow(r.Context(), `
		UPDATE database_views
		SET name = $3, type = $4, config = $5, sort_order = $6, updated_at = now()
		WHERE id = $1 AND database_id = $2
		RETURNING id::text, database_id::text, name, type, config, sort_order, created_at, updated_at
	`, viewID, dbNote.ID, existing.Name, string(existing.Type), cfgBytes, existing.SortOrder).Scan(
		&out.ID, &out.DatabaseID, &out.Name, &outType, &outCfg, &out.SortOrder, &out.CreatedAt, &out.UpdatedAt,
	)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to update view")
		return
	}
	out.Type = ViewType(outType)
	_ = json.Unmarshal(outCfg, &out.Config)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"view": out})
}

// DeleteDatabaseView removes a saved view from a Database Note.
func (h *Handler) DeleteDatabaseView(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}
	viewID, err := uuid.Parse(r.PathValue("viewId"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "view not found")
		return
	}
	res, err := h.pool.Exec(r.Context(), `DELETE FROM database_views WHERE id = $1 AND database_id = $2`, viewID, dbNote.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to delete view")
		return
	}
	if res.RowsAffected() == 0 {
		httpx.WriteError(w, http.StatusNotFound, "view not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// CreateDatabaseRow creates a child Note (parent_database_id) and sets its initial property values.
func (h *Handler) CreateDatabaseRow(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}

	var req struct {
		Title      string         `json:"title"`
		Body       string         `json:"body"`
		Tags       []string       `json:"tags"`
		Properties map[string]any `json:"properties"`
	}
	if err := decodeJSON(r, &req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "Untitled"
	}

	tags := mergeTagsForSave(nil, "", req.Tags, req.Body)

	var rowID string
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO notes (
			owner_id, owner_username, last_edited_by, last_edited_by_username,
			title, body, kind, space, parent_notebook_id, parent_database_id,
			visibility, tags
		)
		VALUES ($1, $2, $1, $2, $3, $4, 'document', $5, $6, $7, $8, $9)
		RETURNING id::text
	`, member.ID, member.Username, title, req.Body, string(dbNote.Space),
		nullableUUID(dbNote.ParentNotebookID), dbNote.ID, string(dbNote.Visibility), tags).Scan(&rowID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to create database row")
		return
	}

	if err := h.syncNoteLinks(r.Context(), rowID, title, req.Body, member); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to index note links")
		return
	}

	if len(req.Properties) > 0 {
		if status, msg := h.upsertRowProperties(r.Context(), dbNote.ID, rowID, req.Properties); status != 0 {
			httpx.WriteError(w, status, msg)
			return
		}
	}

	row, err := h.fetchDatabaseRow(r.Context(), dbNote.ID, rowID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load created row")
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"row": row})
}

// UpdateDatabaseRowProperties updates cell values (and optionally title) on a Database child row Note.
func (h *Handler) UpdateDatabaseRowProperties(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}
	rowID, err := uuid.Parse(r.PathValue("rowId"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "row not found")
		return
	}

	var exists bool
	err = h.pool.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM notes
			WHERE id = $1 AND parent_database_id = $2 AND deleted_at IS NULL
		)
	`, rowID, dbNote.ID).Scan(&exists)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "database error")
		return
	}
	if !exists {
		httpx.WriteError(w, http.StatusNotFound, "row not found")
		return
	}

	var req struct {
		Title      *string        `json:"title"`
		Properties map[string]any `json:"properties"`
	}
	if err := decodeJSON(r, &req); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	if req.Title != nil {
		trimmed := strings.TrimSpace(*req.Title)
		if trimmed == "" {
			httpx.WriteError(w, http.StatusBadRequest, "title cannot be empty")
			return
		}
		if _, err := h.pool.Exec(r.Context(), `
			UPDATE notes
			SET title = $2, last_edited_by = $3, last_edited_by_username = $4, updated_at = now()
			WHERE id = $1
		`, rowID, trimmed, member.ID, member.Username); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "failed to update row title")
			return
		}
	}

	if len(req.Properties) > 0 {
		if status, msg := h.upsertRowProperties(r.Context(), dbNote.ID, rowID.String(), req.Properties); status != 0 {
			httpx.WriteError(w, status, msg)
			return
		}
	}

	row, err := h.fetchDatabaseRow(r.Context(), dbNote.ID, rowID.String())
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to load updated row")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"row": row})
}

// DeleteDatabaseRow soft-deletes a child row Note belonging to a Database.
func (h *Handler) DeleteDatabaseRow(w http.ResponseWriter, r *http.Request) {
	member, ok := auth.RequireAuthenticated(w, r)
	if !ok {
		return
	}
	dbNote, ok := h.fetchAccessibleDatabase(w, r, member, true)
	if !ok {
		return
	}
	rowID, err := uuid.Parse(r.PathValue("rowId"))
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "row not found")
		return
	}

	res, err := h.pool.Exec(r.Context(), `
		UPDATE notes
		SET deleted_at = now(), updated_at = now()
		WHERE id = $1 AND parent_database_id = $2 AND deleted_at IS NULL
	`, rowID, dbNote.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "failed to delete row")
		return
	}
	if res.RowsAffected() == 0 {
		httpx.WriteError(w, http.StatusNotFound, "row not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (h *Handler) upsertRowProperties(ctx context.Context, databaseID, rowID string, props map[string]any) (int, string) {
	validProps := make(map[string]struct{})
	pRows, err := h.pool.Query(ctx, `SELECT id::text FROM database_properties WHERE database_id = $1`, databaseID)
	if err != nil {
		return http.StatusInternalServerError, "database error"
	}
	for pRows.Next() {
		var id string
		if err := pRows.Scan(&id); err != nil {
			pRows.Close()
			return http.StatusInternalServerError, "database error"
		}
		validProps[id] = struct{}{}
	}
	pRows.Close()

	for propID, val := range props {
		if _, ok := validProps[propID]; !ok {
			return http.StatusBadRequest, fmt.Sprintf("unknown property_id %s", propID)
		}
		if val == nil {
			if _, err := h.pool.Exec(ctx, `DELETE FROM database_property_values WHERE note_id = $1 AND property_id = $2`, rowID, propID); err != nil {
				return http.StatusInternalServerError, "failed to clear property value"
			}
			continue
		}
		encoded, err := json.Marshal(val)
		if err != nil {
			return http.StatusBadRequest, "invalid property value"
		}
		if _, err := h.pool.Exec(ctx, `
			INSERT INTO database_property_values (note_id, property_id, value, updated_at)
			VALUES ($1, $2, $3, now())
			ON CONFLICT (note_id, property_id)
			DO UPDATE SET value = EXCLUDED.value, updated_at = now()
		`, rowID, propID, encoded); err != nil {
			return http.StatusInternalServerError, "failed to save property value"
		}
	}

	_, _ = h.pool.Exec(ctx, `UPDATE notes SET updated_at = now() WHERE id = $1`, rowID)
	return 0, ""
}

func (h *Handler) fetchDatabaseRow(ctx context.Context, databaseID, rowID string) (DatabaseRow, error) {
	n, err := h.fetchNoteByID(ctx, rowID)
	if err != nil {
		return DatabaseRow{}, err
	}
	if n.ParentDatabaseID != databaseID {
		return DatabaseRow{}, pgx.ErrNoRows
	}
	props := map[string]any{}
	valRows, err := h.pool.Query(ctx, `
		SELECT property_id::text, value
		FROM database_property_values
		WHERE note_id = $1
	`, rowID)
	if err != nil {
		return DatabaseRow{}, err
	}
	defer valRows.Close()
	for valRows.Next() {
		var propID string
		var raw []byte
		if err := valRows.Scan(&propID, &raw); err != nil {
			return DatabaseRow{}, err
		}
		var decoded any
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &decoded)
		}
		if decoded != nil {
			props[propID] = decoded
		}
	}
	return DatabaseRow{Note: n, Properties: props}, valRows.Err()
}

func rowFieldValue(row DatabaseRow, propID string) any {
	switch propID {
	case "title":
		return row.Title
	case "created_at":
		return row.CreatedAt.Format(time.RFC3339)
	case "updated_at":
		return row.UpdatedAt.Format(time.RFC3339)
	default:
		return row.Properties[propID]
	}
}

func isValueEmpty(v any) bool {
	if v == nil {
		return true
	}
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t) == ""
	case []any:
		return len(t) == 0
	case bool:
		return !t
	default:
		return false
	}
}

func toFloat64(v any) (float64, bool) {
	switch t := v.(type) {
	case float64:
		return t, true
	case int:
		return float64(t), true
	case int64:
		return float64(t), true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(t), 64)
		return f, err == nil
	default:
		return 0, false
	}
}

func toStringSlice(v any) []string {
	switch t := v.(type) {
	case []string:
		return t
	case []any:
		out := make([]string, 0, len(t))
		for _, item := range t {
			out = append(out, fmt.Sprint(item))
		}
		return out
	case string:
		if strings.TrimSpace(t) == "" {
			return nil
		}
		return []string{t}
	default:
		return nil
	}
}

func matchesFilter(row DatabaseRow, prop DatabaseProperty, f DatabaseFilter) bool {
	val := rowFieldValue(row, f.PropertyID)
	switch f.Operator {
	case "is_empty":
		return isValueEmpty(val)
	case "is_not_empty":
		return !isValueEmpty(val)
	case "equals", "not_equals":
		eq := valuesEqual(val, f.Value, prop.Type)
		if f.Operator == "not_equals" {
			return !eq
		}
		return eq
	case "contains", "not_contains":
		has := valueContains(val, f.Value)
		if f.Operator == "not_contains" {
			return !has
		}
		return has
	case "has_any":
		rowItems := toStringSlice(val)
		filterItems := toStringSlice(f.Value)
		for _, rItem := range rowItems {
			for _, fItem := range filterItems {
				if strings.EqualFold(rItem, fItem) {
					return true
				}
			}
		}
		return false
	case "gt", "lt", "gte", "lte":
		return compareFilterValues(val, f.Value, prop.Type, f.Operator)
	default:
		return true
	}
}

func valuesEqual(a, b any, propType PropertyType) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	if propType == PropNumber {
		fa, okA := toFloat64(a)
		fb, okB := toFloat64(b)
		return okA && okB && fa == fb
	}
	if propType == PropCheckbox {
		ba, okA := a.(bool)
		bb, okB := b.(bool)
		return okA && okB && ba == bb
	}
	if propType == PropMultiSelect || propType == PropRelation {
		items := toStringSlice(a)
		target := strings.TrimSpace(fmt.Sprint(b))
		for _, item := range items {
			if strings.EqualFold(item, target) {
				return true
			}
		}
		return false
	}
	return strings.EqualFold(strings.TrimSpace(fmt.Sprint(a)), strings.TrimSpace(fmt.Sprint(b)))
}

func valueContains(a, b any) bool {
	if a == nil || b == nil {
		return false
	}
	needle := strings.ToLower(strings.TrimSpace(fmt.Sprint(b)))
	if needle == "" {
		return true
	}
	if items, ok := a.([]any); ok {
		for _, item := range items {
			if strings.Contains(strings.ToLower(fmt.Sprint(item)), needle) {
				return true
			}
		}
		return false
	}
	return strings.Contains(strings.ToLower(fmt.Sprint(a)), needle)
}

func compareFilterValues(a, b any, propType PropertyType, op string) bool {
	if a == nil || b == nil {
		return false
	}
	if propType == PropNumber {
		fa, okA := toFloat64(a)
		fb, okB := toFloat64(b)
		if !okA || !okB {
			return false
		}
		switch op {
		case "gt":
			return fa > fb
		case "lt":
			return fa < fb
		case "gte":
			return fa >= fb
		case "lte":
			return fa <= fb
		}
		return false
	}
	sa := strings.TrimSpace(fmt.Sprint(a))
	sb := strings.TrimSpace(fmt.Sprint(b))
	switch op {
	case "gt":
		return sa > sb
	case "lt":
		return sa < sb
	case "gte":
		return sa >= sb
	case "lte":
		return sa <= sb
	}
	return false
}

func applyDatabaseFilters(rows []DatabaseRow, propsByID map[string]DatabaseProperty, filters []DatabaseFilter) []DatabaseRow {
	if len(filters) == 0 {
		out := make([]DatabaseRow, len(rows))
		copy(out, rows)
		return out
	}
	out := make([]DatabaseRow, 0, len(rows))
	for _, row := range rows {
		keep := true
		for _, f := range filters {
			if !matchesFilter(row, propsByID[f.PropertyID], f) {
				keep = false
				break
			}
		}
		if keep {
			out = append(out, row)
		}
	}
	return out
}

func compareSortValues(a, b any, propType PropertyType) int {
	emptyA := isValueEmpty(a)
	emptyB := isValueEmpty(b)
	if emptyA && emptyB {
		return 0
	}
	if emptyA {
		return 1 // empty sorts last
	}
	if emptyB {
		return -1
	}
	if propType == PropNumber {
		fa, okA := toFloat64(a)
		fb, okB := toFloat64(b)
		if okA && okB {
			if fa < fb {
				return -1
			}
			if fa > fb {
				return 1
			}
			return 0
		}
	}
	if propType == PropCheckbox {
		ba, _ := a.(bool)
		bb, _ := b.(bool)
		if ba == bb {
			return 0
		}
		if !ba {
			return -1
		}
		return 1
	}
	sa := strings.ToLower(fmt.Sprint(a))
	sb := strings.ToLower(fmt.Sprint(b))
	return strings.Compare(sa, sb)
}

func applyDatabaseSorts(rows []DatabaseRow, propsByID map[string]DatabaseProperty, sorts []DatabaseSort) {
	if len(sorts) == 0 {
		return
	}
	sort.SliceStable(rows, func(i, j int) bool {
		for _, s := range sorts {
			prop := propsByID[s.PropertyID]
			va := rowFieldValue(rows[i], s.PropertyID)
			vb := rowFieldValue(rows[j], s.PropertyID)
			cmp := compareSortValues(va, vb, prop.Type)
			if cmp == 0 {
				continue
			}
			if strings.EqualFold(s.Direction, "desc") {
				return cmp > 0
			}
			return cmp < 0
		}
		return false
	})
}

func buildDatabaseGroups(rows []DatabaseRow, propsByID map[string]DatabaseProperty, groupBy string) []DatabaseGroup {
	prop, hasProp := propsByID[groupBy]
	groupMap := make(map[string]*DatabaseGroup)
	order := make([]string, 0)

	ensureGroup := func(key, label string) *DatabaseGroup {
		if g, ok := groupMap[key]; ok {
			return g
		}
		g := &DatabaseGroup{Key: key, Label: label, Rows: make([]DatabaseRow, 0)}
		groupMap[key] = g
		order = append(order, key)
		return g
	}

	if hasProp && (prop.Type == PropSelect || prop.Type == PropMultiSelect) {
		var opts propertyOptions
		_ = json.Unmarshal(prop.Options, &opts)
		for _, c := range opts.Choices {
			label := c.Label
			if label == "" {
				label = c.ID
			}
			key := c.Label
			if key == "" {
				key = c.ID
			}
			ensureGroup(key, label)
		}
	} else if hasProp && prop.Type == PropCheckbox {
		ensureGroup("true", "Checked")
		ensureGroup("false", "Unchecked")
	}

	for _, row := range rows {
		val := rowFieldValue(row, groupBy)
		if hasProp && (prop.Type == PropMultiSelect || prop.Type == PropRelation) {
			items := toStringSlice(val)
			if len(items) == 0 {
				g := ensureGroup("", "Uncategorized")
				g.Rows = append(g.Rows, row)
			} else {
				for _, item := range items {
					g := ensureGroup(item, item)
					g.Rows = append(g.Rows, row)
				}
			}
			continue
		}
		if hasProp && prop.Type == PropCheckbox {
			b, _ := val.(bool)
			key := "false"
			label := "Unchecked"
			if b {
				key = "true"
				label = "Checked"
			}
			g := ensureGroup(key, label)
			g.Rows = append(g.Rows, row)
			continue
		}
		if isValueEmpty(val) {
			g := ensureGroup("", "Uncategorized")
			g.Rows = append(g.Rows, row)
			continue
		}
		key := strings.TrimSpace(fmt.Sprint(val))
		g := ensureGroup(key, key)
		g.Rows = append(g.Rows, row)
	}

	out := make([]DatabaseGroup, 0, len(order))
	for _, key := range order {
		out = append(out, *groupMap[key])
	}
	return out
}
