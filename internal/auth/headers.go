package auth

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/google/uuid"
)

// Role represents a Household Member's role forwarded by Ollin Core.
type Role string

const (
	RoleAdmin  Role = "admin"
	RoleMember Role = "member"
)

// Member represents the authenticated Household Member from Ollin forward-auth headers.
type Member struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	Role     Role   `json:"role"`
}

// RequireAuthenticated extracts and validates X-Ollin-* identity headers.
// On failure it writes 401 Unauthorized and returns false.
func RequireAuthenticated(w http.ResponseWriter, r *http.Request) (Member, bool) {
	id := strings.TrimSpace(r.Header.Get("X-Ollin-Member-ID"))
	username := strings.TrimSpace(r.Header.Get("X-Ollin-Username"))
	rawRole := strings.ToLower(strings.TrimSpace(r.Header.Get("X-Ollin-Role")))

	if id == "" || username == "" {
		writeUnauthorized(w)
		return Member{}, false
	}
	if _, err := uuid.Parse(id); err != nil {
		writeUnauthorized(w)
		return Member{}, false
	}

	role := RoleMember
	if rawRole == string(RoleAdmin) {
		role = RoleAdmin
	}

	return Member{
		ID:       id,
		Username: username,
		Role:     role,
	}, true
}

func writeUnauthorized(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusUnauthorized)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": "unauthorized"})
}
