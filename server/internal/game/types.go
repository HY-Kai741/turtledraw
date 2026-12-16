package game

import (
	"encoding/json"

	"turtledraw/internal/turtle"
)

// Phase is a room lifecycle phase.
type Phase string

const (
	PhaseLobby    Phase = "lobby"
	PhaseDrawing  Phase = "drawing"
	PhaseRoundEnd Phase = "round_end"
	PhaseGameOver Phase = "game_over"
)

// Settings mirrors RoomSettings in docs/protocol.md §1.
type Settings struct {
	RoundSeconds int      `json:"roundSeconds"`
	MaxCommands  int      `json:"maxCommands"`
	AllowMacros  bool     `json:"allowMacros"`
	WordPack     string   `json:"wordPack"`
	Mulligans    int      `json:"mulligans"`
	CustomWords  []string `json:"customWords"`
}

func defaultSettings() Settings {
	return Settings{
		RoundSeconds: 90,
		MaxCommands:  40,
		AllowMacros:  true,
		WordPack:     "classic",
		Mulligans:    1,
		CustomWords:  []string{},
	}
}

func (s Settings) clone() Settings {
	c := s
	c.CustomWords = make([]string, len(s.CustomWords))
	copy(c.CustomWords, s.CustomWords)
	return c
}

// PlayerView is the per-player public state.
type PlayerView struct {
	ID         string `json:"id"`
	Nickname   string `json:"nickname"`
	Score      int    `json:"score"`
	Connected  bool   `json:"connected"`
	IsHost     bool   `json:"isHost"`
	IsDrawer   bool   `json:"isDrawer"`
	HasGuessed bool   `json:"hasGuessed"`
}

// CanvasView is the drawing canvas snapshot.
type CanvasView struct {
	Strokes      []turtle.Stroke `json:"strokes"`
	CommandCount int             `json:"commandCount"`
	RunID        int             `json:"runId"`
	UpdatedAt    int64           `json:"updatedAt"`
	Warnings     []string        `json:"warnings"`
}

// GuessView is a wrong guess shown in the guesses list.
type GuessView struct {
	ID       string `json:"id"`
	PlayerID string `json:"playerId"`
	Nickname string `json:"nickname"`
	Text     string `json:"text"`
	At       int64  `json:"at"`
}

// RoundView is the current-round snapshot, personalised for the viewer.
type RoundView struct {
	Number         int         `json:"number"`
	TotalRounds    int         `json:"totalRounds"`
	DrawerID       string      `json:"drawerId"`
	DrawerNickname string      `json:"drawerNickname"`
	StartedAt      int64       `json:"startedAt"`
	EndsAt         int64       `json:"endsAt"`
	WordLength     int         `json:"wordLength"`
	WordCategory   string      `json:"wordCategory"`
	WordDifficulty int         `json:"wordDifficulty"`
	Word           *string     `json:"word"`
	Hint           *string     `json:"hint"`
	MulligansLeft  int         `json:"mulligansLeft"`
	Guesses        []GuessView `json:"guesses"`
	CorrectCount   int         `json:"correctCount"`
	Canvas         CanvasView  `json:"canvas"`
}

// Delta is one player's score change for the round.
type Delta struct {
	PlayerID string `json:"playerId"`
	Delta    int    `json:"delta"`
}

// LastRoundView summarises the just-finished round.
type LastRoundView struct {
	RoundNumber       int      `json:"roundNumber"`
	Word              string   `json:"word"`
	Reason            string   `json:"reason"`
	DrawerID          string   `json:"drawerId"`
	CorrectGuesserIDs []string `json:"correctGuesserIds"`
	Deltas            []Delta  `json:"deltas"`
}

// RoomState is the full personalised state pushed to a client.
type RoomState struct {
	Code        string         `json:"code"`
	Phase       Phase          `json:"phase"`
	HostID      string         `json:"hostId"`
	Settings    Settings       `json:"settings"`
	Players     []PlayerView   `json:"players"`
	Round       *RoundView     `json:"round"`
	LastRound   *LastRoundView `json:"lastRound"`
	RoundEndsAt *int64         `json:"roundEndsAt"`
	RoundNumber int            `json:"roundNumber"`
	TotalRounds int            `json:"totalRounds"`
}

// CreateResult is returned by POST /api/rooms and POST /api/rooms/{code}/join.
type CreateResult struct {
	Code       string    `json:"code"`
	PlayerID   string    `json:"playerId"`
	Token      string    `json:"token"`
	State      RoomState `json:"state"`
	ServerTime int64     `json:"serverTime"`
}

// Info is returned by GET /api/rooms/{code}.
type Info struct {
	Code        string `json:"code"`
	Phase       Phase  `json:"phase"`
	PlayerCount int    `json:"playerCount"`
	Joinable    bool   `json:"joinable"`
}

// --- server -> client messages ---

type stateMsg struct {
	Type       string    `json:"type"`
	State      RoomState `json:"state"`
	ServerTime int64     `json:"serverTime"`
}

type guessResultMsg struct {
	Type    string `json:"type"`
	Correct bool   `json:"correct"`
	Text    string `json:"text"`
}

type kickedMsg struct {
	Type   string `json:"type"`
	Reason string `json:"reason"`
}

type errorMsg struct {
	Type    string `json:"type"`
	Code    string `json:"code"`
	Message string `json:"message"`
	Line    int    `json:"line,omitempty"`
	Column  int    `json:"column,omitempty"`
}

type pongMsg struct {
	Type string `json:"type"`
	T    int64  `json:"t"`
}

// --- client -> server messages ---

type inMsg struct {
	Type     string          `json:"type"`
	Settings json.RawMessage `json:"settings"`
	Source   string          `json:"source"`
	Text     string          `json:"text"`
	PlayerID string          `json:"playerId"`
	T        int64           `json:"t"`
}
