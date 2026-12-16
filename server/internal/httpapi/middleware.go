package httpapi

import (
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"turtledraw/internal/auth"
	"turtledraw/internal/store"
)

// withSecurity applies global security headers (and CSP), HSTS on HTTPS, and
// Cache-Control: no-store for auth/account endpoints.
func (s *Server) withSecurity(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("Content-Security-Policy",
			"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "+
				"img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ws: wss:; "+
				"object-src 'none'; base-uri 'self'; frame-ancestors 'none'")
		if s.cookieSecure(r) {
			h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		p := r.URL.Path
		if strings.HasPrefix(p, "/api/auth/") || strings.HasPrefix(p, "/api/account/") {
			h.Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}

// csrf enforces the X-Requested-With header plus an Origin check on auth/account
// state-changing requests.
func (s *Server) csrf(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Requested-With") != "turtledraw" {
			writeError(w, http.StatusForbidden, "CSRF_FAILED", "缺少必要的请求头")
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			if !s.originAllowed(r, origin) {
				writeError(w, http.StatusForbidden, "CSRF_FAILED", "请求来源不被允许")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) originAllowed(r *http.Request, origin string) bool {
	if s.cfg.PublicBaseURL != "" && strings.EqualFold(origin, originOf(s.cfg.PublicBaseURL)) {
		return true
	}
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	if s.cfg.TrustProxy {
		if proto := r.Header.Get("X-Forwarded-Proto"); proto != "" {
			scheme = strings.ToLower(strings.TrimSpace(proto))
		}
	}
	host := r.Host
	if s.cfg.TrustProxy {
		if xh := r.Header.Get("X-Forwarded-Host"); xh != "" {
			host = strings.TrimSpace(xh)
		}
	}
	return strings.EqualFold(origin, scheme+"://"+host)
}

func originOf(u string) string {
	u = strings.TrimRight(u, "/")
	// strip any path: keep scheme://host[:port]
	if i := strings.Index(u, "://"); i >= 0 {
		rest := u[i+3:]
		if j := strings.IndexByte(rest, '/'); j >= 0 {
			rest = rest[:j]
		}
		return u[:i+3] + rest
	}
	return u
}

// clientIP returns the real client IP, honoring X-Forwarded-For only when
// TRUST_PROXY is enabled.
func (s *Server) clientIP(r *http.Request) string {
	if s.cfg.TrustProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			first := strings.TrimSpace(strings.Split(xff, ",")[0])
			if first != "" {
				return first
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// cookieSecure decides the Secure flag for Set-Cookie / HSTS.
func (s *Server) cookieSecure(r *http.Request) bool {
	switch strings.ToLower(strings.TrimSpace(s.cfg.CookieSecure)) {
	case "true":
		return true
	case "false":
		return false
	}
	if r.TLS != nil {
		return true
	}
	if s.cfg.TrustProxy && strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https") {
		return true
	}
	return false
}

func (s *Server) userAgent(r *http.Request) string {
	return r.UserAgent()
}

func (s *Server) sessionToken(r *http.Request) string {
	c, err := r.Cookie(auth.SessionCookieName)
	if err != nil {
		return ""
	}
	return c.Value
}

func (s *Server) setSessionCookie(w http.ResponseWriter, r *http.Request, token string) {
	maxAge := int(s.cfg.SessionTTL / time.Second)
	http.SetCookie(w, auth.SessionCookie(token, maxAge, s.cookieSecure(r)))
}

func (s *Server) clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, auth.ClearSessionCookie(s.cookieSecure(r)))
}

// currentUserID returns the authenticated user's id, or "" for guests.
func (s *Server) currentUserID(r *http.Request) string {
	if s.auth == nil {
		return ""
	}
	u := s.auth.CurrentUser(s.sessionToken(r))
	if u == nil {
		return ""
	}
	return u.ID
}

// requireUser authenticates the session or writes 401 and returns ok=false.
func (s *Server) requireUser(w http.ResponseWriter, r *http.Request) (*store.User, *store.Session, bool) {
	u, sess, err := s.auth.Authenticate(s.sessionToken(r))
	if err != nil {
		if ae := auth.AsAPIError(err); ae.Status == http.StatusUnauthorized {
			writeError(w, ae.Status, ae.Code, ae.Message)
		} else {
			s.writeAuthError(w, err)
		}
		return nil, nil, false
	}
	return u, sess, true
}

// writeAuthError maps a typed auth error to an HTTP response. Retry-After is set
// for 429 responses.
func (s *Server) writeAuthError(w http.ResponseWriter, err error) {
	ae := auth.AsAPIError(err)
	if ae.Status == http.StatusInternalServerError {
		s.log.Error("auth internal error", "err", err)
	}
	if ae.RetryAfter > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(ae.RetryAfter))
	}
	writeError(w, ae.Status, ae.Code, ae.Message)
}
