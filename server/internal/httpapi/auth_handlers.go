package httpapi

import (
	"errors"
	"net/http"
	"strconv"

	"turtledraw/internal/auth"
	"turtledraw/internal/store"
)

func userToJSON(u *store.User) map[string]any {
	return map[string]any{
		"id":               u.ID,
		"username":         u.Username,
		"email":            u.Email,
		"twoFactorEnabled": u.TOTPEnabled,
		"createdAt":        u.CreatedAt,
	}
}

// GET /api/auth/config
func (s *Server) handleAuthConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"registrationEnabled": s.auth.RegistrationEnabled(),
		"smtpEnabled":         s.auth.SMTPEnabled(),
		"passwordMinLength":   auth.PasswordMinLength,
	})
}

// POST /api/auth/register
func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_INPUT", "请求格式不正确")
		return
	}
	user, token, err := s.auth.Register(body.Username, body.Email, body.Password, s.clientIP(r), s.userAgent(r))
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	s.setSessionCookie(w, r, token)
	writeJSON(w, http.StatusCreated, map[string]any{"user": userToJSON(user)})
}

// POST /api/auth/login
func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Identifier string `json:"identifier"`
		Password   string `json:"password"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_INPUT", "请求格式不正确")
		return
	}
	res, err := s.auth.Login(body.Identifier, body.Password, s.clientIP(r), s.userAgent(r))
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	if res.TwoFactorRequired {
		writeJSON(w, http.StatusOK, map[string]any{
			"twoFactorRequired": true,
			"challengeToken":    res.ChallengeToken,
		})
		return
	}
	s.setSessionCookie(w, r, res.Token)
	writeJSON(w, http.StatusOK, map[string]any{"user": userToJSON(res.User)})
}

// POST /api/auth/login/2fa
func (s *Server) handleLogin2FA(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ChallengeToken string `json:"challengeToken"`
		Code           string `json:"code"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_INPUT", "请求格式不正确")
		return
	}
	user, token, err := s.auth.Login2FA(body.ChallengeToken, body.Code, s.clientIP(r), s.userAgent(r))
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	s.setSessionCookie(w, r, token)
	writeJSON(w, http.StatusOK, map[string]any{"user": userToJSON(user)})
}

// POST /api/auth/logout
func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	s.auth.Logout(s.sessionToken(r))
	s.clearSessionCookie(w, r)
	w.WriteHeader(http.StatusNoContent)
}

// POST /api/auth/forgot
func (s *Server) handleForgot(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email string `json:"email"`
	}
	// Ignore decode errors: the response is always 202 to avoid enumeration.
	_ = decodeJSON(w, r, &body)
	s.auth.Forgot(body.Email, s.clientIP(r), s.userAgent(r))
	writeJSON(w, http.StatusAccepted, map[string]any{"ok": true})
}

// POST /api/auth/reset
func (s *Server) handleReset(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token       string `json:"token"`
		NewPassword string `json:"newPassword"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_INPUT", "请求格式不正确")
		return
	}
	if err := s.auth.Reset(body.Token, body.NewPassword, s.clientIP(r), s.userAgent(r)); err != nil {
		s.writeAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// GET /api/auth/me
//
// Guests get 200 {user:null, stats:null, recentWorks:[]} instead of 401 so a
// normal anonymous page load never produces a console error. Account endpoints
// still return 401 when unauthenticated.
func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	user, stats, works, err := s.auth.Me(s.sessionToken(r))
	if errors.Is(err, auth.ErrUnauthorized) {
		writeJSON(w, http.StatusOK, map[string]any{
			"user":        nil,
			"stats":       nil,
			"recentWorks": []store.GalleryItem{},
		})
		return
	}
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	if works == nil {
		works = []store.GalleryItem{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user":        userToJSON(user),
		"stats":       stats,
		"recentWorks": works,
	})
}

// GET /api/account/sessions
func (s *Server) handleListSessions(w http.ResponseWriter, r *http.Request) {
	sessions, err := s.auth.ListSessions(s.sessionToken(r))
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	out := make([]map[string]any, 0, len(sessions))
	for _, v := range sessions {
		out = append(out, map[string]any{
			"id":         v.ID,
			"createdAt":  v.CreatedAt,
			"lastSeenAt": v.LastSeenAt,
			"ip":         v.IP,
			"userAgent":  v.UserAgent,
			"current":    v.Current,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"sessions": out})
}

// DELETE /api/account/sessions/{id}
func (s *Server) handleRevokeSession(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	current, err := s.auth.RevokeSession(s.sessionToken(r), id, s.clientIP(r), s.userAgent(r))
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	if current {
		s.clearSessionCookie(w, r)
	}
	w.WriteHeader(http.StatusNoContent)
}

// POST /api/account/sessions/revoke-others
func (s *Server) handleRevokeOthers(w http.ResponseWriter, r *http.Request) {
	n, err := s.auth.RevokeOtherSessions(s.sessionToken(r), s.clientIP(r), s.userAgent(r))
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"revoked": n})
}

// POST /api/account/password
func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	var body struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_INPUT", "请求格式不正确")
		return
	}
	if err := s.auth.ChangePassword(s.sessionToken(r), body.CurrentPassword, body.NewPassword, s.clientIP(r), s.userAgent(r)); err != nil {
		s.writeAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// GET /api/account/audit?limit=20
func (s *Server) handleAudit(w http.ResponseWriter, r *http.Request) {
	limit := 20
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			limit = n
		}
	}
	if limit < 1 {
		limit = 1
	}
	if limit > 50 {
		limit = 50
	}
	events, err := s.auth.AuditList(s.sessionToken(r), limit)
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	out := make([]map[string]any, 0, len(events))
	for _, e := range events {
		out = append(out, map[string]any{
			"event":     e.Event,
			"createdAt": e.CreatedAt,
			"ip":        e.IP,
			"userAgent": e.UserAgent,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": out})
}

// POST /api/account/2fa/setup
func (s *Server) handle2FASetup(w http.ResponseWriter, r *http.Request) {
	secret, uri, exp, err := s.auth.Setup2FA(s.sessionToken(r))
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"secret":     secret,
		"otpauthUri": uri,
		"expiresAt":  exp,
	})
}

// POST /api/account/2fa/enable
func (s *Server) handle2FAEnable(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Code string `json:"code"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_INPUT", "请求格式不正确")
		return
	}
	codes, err := s.auth.Enable2FA(s.sessionToken(r), body.Code, s.clientIP(r), s.userAgent(r))
	if err != nil {
		s.writeAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"recoveryCodes": codes})
}

// POST /api/account/2fa/disable
func (s *Server) handle2FADisable(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_INPUT", "请求格式不正确")
		return
	}
	if err := s.auth.Disable2FA(s.sessionToken(r), body.Password, body.Code, s.clientIP(r), s.userAgent(r)); err != nil {
		s.writeAuthError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// POST /api/account/delete
func (s *Server) handleDeleteAccount(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_INPUT", "请求格式不正确")
		return
	}
	if err := s.auth.DeleteAccount(s.sessionToken(r), body.Password, body.Code, s.clientIP(r), s.userAgent(r)); err != nil {
		s.writeAuthError(w, err)
		return
	}
	s.clearSessionCookie(w, r)
	w.WriteHeader(http.StatusNoContent)
}
