// Protocol types — mirrors docs/protocol.md exactly (camelCase).

export type Phase = "lobby" | "drawing" | "round_end" | "game_over";
export type WordPack = "classic" | "easy" | "geek";

export interface Stroke {
  color: string;
  width: number;
  points: [number, number][];
}

export interface RoomSettings {
  roundSeconds: number;
  maxCommands: number;
  allowMacros: boolean;
  wordPack: WordPack;
  mulligans: number;
  customWords: string[];
}

export interface PlayerView {
  id: string;
  nickname: string;
  score: number;
  connected: boolean;
  isHost: boolean;
  isDrawer: boolean;
  hasGuessed: boolean;
}

export interface CanvasView {
  strokes: Stroke[];
  commandCount: number;
  runId: number;
  updatedAt: number;
  warnings: string[];
}

export interface GuessView {
  id: string;
  playerId: string;
  nickname: string;
  text: string;
  at: number;
}

export interface RoundView {
  number: number;
  totalRounds: number;
  drawerId: string;
  drawerNickname: string;
  startedAt: number;
  endsAt: number;
  wordLength: number;
  wordCategory: string;
  wordDifficulty: 1 | 2 | 3;
  word: string | null;
  hint: string | null;
  mulligansLeft: number;
  guesses: GuessView[];
  correctCount: number;
  canvas: CanvasView;
}

export interface LastRoundView {
  roundNumber: number;
  word: string;
  reason: "timeout" | "all_guessed" | "skipped";
  drawerId: string;
  correctGuesserIds: string[];
  deltas: { playerId: string; delta: number }[];
}

export interface RoomState {
  code: string;
  phase: Phase;
  hostId: string;
  settings: RoomSettings;
  players: PlayerView[];
  round: RoundView | null;
  lastRound: LastRoundView | null;
  roundEndsAt: number | null;
  roundNumber: number;
  totalRounds: number;
}

// ---- REST payloads ----

export interface WordPackInfo {
  id: WordPack;
  name: string;
  description: string;
  count: number;
}

export interface MetaResponse {
  version: string;
  limits: { minPlayers: number; maxPlayers: number };
  defaults: RoomSettings;
  wordPacks: WordPackInfo[];
}

export interface AuthResponse {
  code: string;
  playerId: string;
  token: string;
  state: RoomState;
  serverTime: number;
}

export interface RoomBrief {
  code: string;
  phase: Phase;
  playerCount: number;
  joinable: boolean;
}

export interface GalleryItem {
  id: string;
  word: string;
  category: string;
  drawerName: string;
  commands: string;
  strokes: Stroke[];
  commandCount: number;
  createdAt: number;
}

export interface GalleryResponse {
  items: GalleryItem[];
  total: number;
}

export interface DailyToday {
  attempts: number;
  passes: number;
  bestCommands: number | null;
  youPassed: boolean;
  yourBest: number | null;
}

export interface DailyResponse {
  date: string;
  index: number;
  title: string;
  hint: string;
  allowed: string[];
  maxCommands: number;
  par: number;
  target: { strokes: Stroke[]; commandCount: number };
  solution: { commands: string } | null;
  today: DailyToday;
}

export interface DailySubmitError {
  code: string;
  message: string;
  line?: number;
  column?: number;
}

export interface DailySubmitResult {
  ok: boolean;
  error?: DailySubmitError;
  pass?: boolean;
  stars?: number;
  similarity?: number;
  coverage?: number;
  precision?: number;
  commandCount?: number;
  par?: number;
  bestCommands?: number;
  solution?: { commands: string } | null;
}

// ---- WebSocket messages ----

export type ClientMessage =
  | { type: "set_settings"; settings: Partial<RoomSettings> }
  | { type: "start_game" }
  | { type: "run_program"; source: string }
  | { type: "clear_canvas" }
  | { type: "guess"; text: string }
  | { type: "reroll_word" }
  | { type: "next_round" }
  | { type: "skip_round" }
  | { type: "play_again" }
  | { type: "kick_player"; playerId: string }
  | { type: "leave_room" }
  | { type: "ping"; t: number };

export type ServerMessage =
  | { type: "state"; state: RoomState; serverTime: number }
  | { type: "guess_result"; correct: boolean; text: string }
  | { type: "kicked"; reason: string }
  | { type: "error"; code: string; message: string; line?: number; column?: number }
  | { type: "pong"; t: number };
