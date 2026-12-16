// Package httpapi exposes the REST endpoints, the WebSocket endpoint and the
// optional static frontend, all on a single net/http mux.
package httpapi

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"turtledraw/internal/auth"
	"turtledraw/internal/content"
	"turtledraw/internal/daily"
	"turtledraw/internal/game"
	"turtledraw/internal/store"
	"turtledraw/internal/turtle"
)

// Version is reported by /api/meta.
const Version = "1.0.0"

// Config carries the runtime settings the HTTP layer needs.
type Config struct {
	CookieSecure  string // "auto" | "true" | "false"
	TrustProxy    bool
	PublicBaseURL string
	SessionTTL    time.Duration
}

// Server wires the HTTP handlers to the game manager, store and auth service.
type Server struct {
	mgr    *game.Manager
	store  *store.Store
	webDir string
	log    *slog.Logger
	auth   *auth.Service
	cfg    Config
}

// New builds a Server. webDir may point to a directory that does not exist yet;
// in that case only the API is served.
func New(mgr *game.Manager, st *store.Store, webDir string, logger *slog.Logger, authSvc *auth.Service, cfg Config) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	if cfg.SessionTTL <= 0 {
		cfg.SessionTTL = 30 * 24 * time.Hour
	}
	return &Server{mgr: mgr, store: st, webDir: webDir, log: logger, auth: authSvc, cfg: cfg}
}

// Handler returns the root HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/meta", s.handleMeta)
	mux.HandleFunc("POST /api/rooms", s.handleCreateRoom)
	mux.HandleFunc("POST /api/rooms/{code}/join", s.handleJoinRoom)
	mux.HandleFunc("GET /api/rooms/{code}", s.handleRoomInfo)

	mux.HandleFunc("GET /api/auth/config", s.handleAuthConfig)
	mux.Handle("POST /api/auth/register", s.csrf(http.HandlerFunc(s.handleRegister)))
	mux.Handle("POST /api/auth/login", s.csrf(http.HandlerFunc(s.handleLogin)))
	mux.Handle("POST /api/auth/login/2fa", s.csrf(http.HandlerFunc(s.handleLogin2FA)))
	mux.Handle("POST /api/auth/logout", s.csrf(http.HandlerFunc(s.handleLogout)))
	mux.Handle("POST /api/auth/forgot", s.csrf(http.HandlerFunc(s.handleForgot)))
	mux.Handle("POST /api/auth/reset", s.csrf(http.HandlerFunc(s.handleReset)))
	mux.HandleFunc("GET /api/auth/me", s.handleMe)

	mux.HandleFunc("GET /api/account/sessions", s.handleListSessions)
	mux.Handle("DELETE /api/account/sessions/{id}", s.csrf(http.HandlerFunc(s.handleRevokeSession)))
	mux.Handle("POST /api/account/sessions/revoke-others", s.csrf(http.HandlerFunc(s.handleRevokeOthers)))
	mux.Handle("POST /api/account/password", s.csrf(http.HandlerFunc(s.handleChangePassword)))
	mux.HandleFunc("GET /api/account/audit", s.handleAudit)
	mux.Handle("POST /api/account/2fa/setup", s.csrf(http.HandlerFunc(s.handle2FASetup)))
	mux.Handle("POST /api/account/2fa/enable", s.csrf(http.HandlerFunc(s.handle2FAEnable)))
	mux.Handle("POST /api/account/2fa/disable", s.csrf(http.HandlerFunc(s.handle2FADisable)))
	mux.Handle("POST /api/account/delete", s.csrf(http.HandlerFunc(s.handleDeleteAccount)))

	mux.HandleFunc("GET /api/daily", s.handleDailyGet)
	mux.HandleFunc("POST /api/daily/submit", s.handleDailySubmit)
	mux.HandleFunc("GET /api/daily/solution", s.handleDailySolution)
	mux.HandleFunc("GET /api/gallery", s.handleGalleryList)
	mux.HandleFunc("GET /api/gallery/{id}", s.handleGalleryGet)
	mux.HandleFunc("GET /ws", s.mgr.ServeWS)
	return s.withSecurity(s.withStatic(mux))
}

func (s *Server) withStatic(api http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if p == "/ws" || p == "/api" || strings.HasPrefix(p, "/api/") {
			api.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.NotFound(w, r)
			return
		}
		if s.webDir == "" {
			http.NotFound(w, r)
			return
		}
		clean := path.Clean("/" + p)
		fp := filepath.Join(s.webDir, filepath.FromSlash(clean))
		if info, err := os.Stat(fp); err == nil && !info.IsDir() {
			http.ServeFile(w, r, fp)
			return
		}
		index := filepath.Join(s.webDir, "index.html")
		if _, err := os.Stat(index); err == nil {
			http.ServeFile(w, r, index)
			return
		}
		http.NotFound(w, r)
	})
}

// --- helpers ---

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]string{"code": code, "message": message},
	})
}

// decodeJSON reads a size-limited JSON body.
func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	dec := json.NewDecoder(r.Body)
	return dec.Decode(dst)
}

// rateLimit enforces a per-IP fixed-window limit for otherwise unauthenticated
// endpoints. It writes a 429 (with Retry-After) and returns false when the
// caller should stop. When auth is not wired (legacy tests) it is a no-op.
func (s *Server) rateLimit(w http.ResponseWriter, r *http.Request, key string, limit int, period time.Duration) bool {
	if s.auth == nil {
		return true
	}
	ok, retry := s.auth.AllowIP(key, limit, period)
	if ok {
		return true
	}
	w.Header().Set("Retry-After", strconv.Itoa(retry))
	writeError(w, http.StatusTooManyRequests, "RATE_LIMITED", "操作过于频繁，请 "+strconv.Itoa(retry)+" 秒后再试。")
	return false
}

// --- handlers ---

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleMeta(w http.ResponseWriter, r *http.Request) {
	type limits struct {
		MinPlayers int `json:"minPlayers"`
		MaxPlayers int `json:"maxPlayers"`
	}
	type defaults struct {
		RoundSeconds int      `json:"roundSeconds"`
		MaxCommands  int      `json:"maxCommands"`
		AllowMacros  bool     `json:"allowMacros"`
		WordPack     string   `json:"wordPack"`
		Mulligans    int      `json:"mulligans"`
		CustomWords  []string `json:"customWords"`
	}
	resp := struct {
		Version   string             `json:"version"`
		Limits    limits             `json:"limits"`
		Defaults  defaults           `json:"defaults"`
		WordPacks []content.PackInfo `json:"wordPacks"`
	}{
		Version:   Version,
		Limits:    limits{MinPlayers: 2, MaxPlayers: 8},
		Defaults:  defaults{RoundSeconds: 90, MaxCommands: 40, AllowMacros: true, WordPack: "classic", Mulligans: 1, CustomWords: []string{}},
		WordPacks: content.Packs(),
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleCreateRoom(w http.ResponseWriter, r *http.Request) {
	if !s.rateLimit(w, r, "rooms_ip:"+s.clientIP(r), auth.RoomPerIPLimit, auth.RoomPerIPWindow) {
		return
	}
	var body struct {
		Nickname string `json:"nickname"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "请求格式不正确")
		return
	}
	userID := s.currentUserID(r)
	res, err := s.mgr.CreateRoom(body.Nickname, userID)
	if err != nil {
		s.writeGameError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, res)
}

func (s *Server) handleJoinRoom(w http.ResponseWriter, r *http.Request) {
	if !s.rateLimit(w, r, "rooms_ip:"+s.clientIP(r), auth.RoomPerIPLimit, auth.RoomPerIPWindow) {
		return
	}
	code := r.PathValue("code")
	var body struct {
		Nickname string `json:"nickname"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "请求格式不正确")
		return
	}
	userID := s.currentUserID(r)
	res, err := s.mgr.JoinRoom(code, body.Nickname, userID)
	if err != nil {
		s.writeGameError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, res)
}

func (s *Server) handleRoomInfo(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	info, ok := s.mgr.RoomInfo(code)
	if !ok {
		writeError(w, http.StatusNotFound, "ROOM_NOT_FOUND", "房间不存在")
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) writeGameError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, game.ErrInvalidNickname):
		writeError(w, http.StatusBadRequest, "INVALID_NICKNAME", "昵称不能为空且最多 16 个字符")
	case errors.Is(err, game.ErrRoomNotFound):
		writeError(w, http.StatusNotFound, "ROOM_NOT_FOUND", "房间不存在")
	case errors.Is(err, game.ErrRoomFull):
		writeError(w, http.StatusConflict, "ROOM_FULL", "房间已满")
	case errors.Is(err, game.ErrRoomInProgress):
		writeError(w, http.StatusConflict, "ROOM_IN_PROGRESS", "游戏正在进行中")
	default:
		s.log.Error("http 500", "path", "game", "err", err)
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务器内部错误")
	}
}

// --- daily ---

type solution struct {
	Commands string `json:"commands"`
}

type dailyTarget struct {
	Strokes      []turtle.Stroke `json:"strokes"`
	CommandCount int             `json:"commandCount"`
}

type dailyToday struct {
	Attempts     int  `json:"attempts"`
	Passes       int  `json:"passes"`
	BestCommands *int `json:"bestCommands"`
	YouPassed    bool `json:"youPassed"`
	YourBest     *int `json:"yourBest"`
}

func (s *Server) handleDailyGet(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	clientID := r.URL.Query().Get("clientId")
	userID := s.currentUserID(r)
	problem, idx, err := content.ProblemForDate(dateStr)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_DATE", "日期格式应为 YYYY-MM-DD")
		return
	}
	day := dayFor(dateStr)
	stats, serr := s.store.DailyStats(day)
	if serr != nil {
		s.log.Error("daily stats", "err", serr)
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务器内部错误")
		return
	}
	youPassed, yourBest, _ := s.store.ClientDaily(day, clientID, userID)
	var sol *solution
	if youPassed {
		sol = &solution{Commands: problem.Commands}
	}
	resp := struct {
		Date        string      `json:"date"`
		Index       int         `json:"index"`
		Title       string      `json:"title"`
		Hint        string      `json:"hint"`
		Allowed     []string    `json:"allowed"`
		MaxCommands int         `json:"maxCommands"`
		Par         int         `json:"par"`
		Target      dailyTarget `json:"target"`
		Solution    *solution   `json:"solution"`
		Today       dailyToday  `json:"today"`
	}{
		Date:        day,
		Index:       idx,
		Title:       problem.Title,
		Hint:        problem.Hint,
		Allowed:     problem.Allowed,
		MaxCommands: problem.MaxCommands,
		Par:         problem.Par,
		Target:      dailyTarget{Strokes: problem.Target.Strokes, CommandCount: problem.Par},
		Solution:    sol,
		Today: dailyToday{
			Attempts:     stats.Attempts,
			Passes:       stats.Passes,
			BestCommands: stats.BestCommands,
			YouPassed:    youPassed,
			YourBest:     yourBest,
		},
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleDailySubmit(w http.ResponseWriter, r *http.Request) {
	if !s.rateLimit(w, r, "daily_submit_ip:"+s.clientIP(r), auth.DailySubmitPerIPLimit, auth.DailySubmitPerIPWindow) {
		return
	}
	var body struct {
		Date     string `json:"date"`
		ClientID string `json:"clientId"`
		Commands string `json:"commands"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "请求格式不正确")
		return
	}
	userID := s.currentUserID(r)
	day := dayFor(body.Date)
	problem, _, err := content.ProblemForDate(body.Date)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_DATE", "日期格式应为 YYYY-MM-DD")
		return
	}
	res, terr := turtle.Eval(body.Commands, turtle.Options{MaxCommands: problem.MaxCommands, Allowed: problem.Allowed})
	if terr != nil {
		writeJSON(w, http.StatusOK, struct {
			Ok    bool          `json:"ok"`
			Error *turtle.Error `json:"error"`
		}{Ok: false, Error: terr})
		return
	}
	jr := daily.Judge(problem.Target.Strokes, res.Strokes, res.CommandCount, problem.Par, problem.MaxCommands)
	if err := s.store.AddDailyAttempt(store.DailyAttempt{
		Day:          day,
		ClientID:     body.ClientID,
		UserID:       userID,
		Commands:     body.Commands,
		Passed:       jr.Pass,
		Stars:        jr.Stars,
		Similarity:   jr.Similarity,
		Coverage:     jr.Coverage,
		Precision:    jr.Precision,
		CommandCount: res.CommandCount,
		CreatedAt:    nowMs(),
	}); err != nil {
		s.log.Error("daily attempt save", "err", err)
	}
	_, yourBest, _ := s.store.ClientDaily(day, body.ClientID, userID)
	var sol *solution
	if jr.Pass {
		sol = &solution{Commands: problem.Commands}
	}
	writeJSON(w, http.StatusOK, struct {
		Ok           bool      `json:"ok"`
		Pass         bool      `json:"pass"`
		Stars        int       `json:"stars"`
		Similarity   float64   `json:"similarity"`
		Coverage     float64   `json:"coverage"`
		Precision    float64   `json:"precision"`
		CommandCount int       `json:"commandCount"`
		Par          int       `json:"par"`
		BestCommands *int      `json:"bestCommands"`
		Solution     *solution `json:"solution"`
	}{
		Ok: true, Pass: jr.Pass, Stars: jr.Stars, Similarity: jr.Similarity,
		Coverage: jr.Coverage, Precision: jr.Precision, CommandCount: res.CommandCount,
		Par: problem.Par, BestCommands: yourBest, Solution: sol,
	})
}

func (s *Server) handleDailySolution(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	clientID := r.URL.Query().Get("clientId")
	userID := s.currentUserID(r)
	problem, _, err := content.ProblemForDate(dateStr)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_DATE", "日期格式应为 YYYY-MM-DD")
		return
	}
	day := dayFor(dateStr)
	passed, herr := s.store.HasPassed(day, clientID, userID)
	if herr != nil {
		s.log.Error("daily hasPassed", "err", herr)
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务器内部错误")
		return
	}
	if !passed {
		writeError(w, http.StatusForbidden, "SOLUTION_LOCKED", "通过本题后才能查看参考答案")
		return
	}
	writeJSON(w, http.StatusOK, solution{Commands: problem.Commands})
}

// --- gallery ---

func (s *Server) handleGalleryList(w http.ResponseWriter, r *http.Request) {
	limit := 24
	offset := 0
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			limit = n
		}
	}
	if v := r.URL.Query().Get("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			offset = n
		}
	}
	if limit < 1 {
		limit = 1
	}
	if limit > 50 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	items, total, err := s.store.ListGallery(limit, offset)
	if err != nil {
		s.log.Error("gallery list", "err", err)
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务器内部错误")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total})
}

func (s *Server) handleGalleryGet(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	item, err := s.store.GetGallery(id)
	if err != nil {
		s.log.Error("gallery get", "err", err)
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务器内部错误")
		return
	}
	if item == nil {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "作品不存在")
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func dayFor(dateStr string) string {
	if dateStr == "" {
		return content.Today()
	}
	return dateStr
}

func nowMs() int64 { return time.Now().UnixMilli() }
