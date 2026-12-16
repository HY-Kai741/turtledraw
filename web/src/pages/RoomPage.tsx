import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Check,
  Clock,
  Crown,
  Eye,
  Home,
  Lightbulb,
  Loader2,
  RefreshCw,
  Send,
  Share2,
  SkipForward,
  Trophy,
  WifiOff,
  ChevronDown,
  ChevronUp,
  RotateCw,
  ArrowLeft,
} from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { DialoguePanel } from "@/components/ui/DialoguePanel";
import { ChoiceButton } from "@/components/ui/ChoiceButton";
import { Button } from "@/components/ui/Button";
import { Pill, StatPill } from "@/components/ui/Pill";
import { InfoCard, SlotCard } from "@/components/ui/InfoCard";
import { TurtleCanvas } from "@/components/ui/TurtleCanvas";
import { TurtleEditor, type EditorError } from "@/components/ui/TurtleEditor";
import { useToast } from "@/components/ui/Toast";
import { Brand } from "@/components/Brand";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useCountdown } from "@/hooks/useCountdown";
import { api, errorMessage } from "@/lib/api";
import { copyText, formatClock, starString, buildResultShareText, slugFilename } from "@/lib/format";
import { loadDraft, loadIdentity, saveDraft } from "@/lib/storage";
import { useRoomStore } from "@/store/room";
import type { PlayerView, RoundView, RoomState } from "@/lib/types";
import { cn } from "@/lib/cn";

const AVATAR_COLORS = [
  "#6366f1",
  "#ec4899",
  "#10b981",
  "#d97706",
  "#8b5cf6",
  "#dc2626",
  "#64748b",
  "#0ea5e9",
];

export function RoomPage() {
  useDocumentTitle("游戏室");
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const room = useRoomStore((s) => s.room);
  const connState = useRoomStore((s) => s.connState);
  const connect = useRoomStore((s) => s.connect);
  const send = useRoomStore((s) => s.send);
  const leave = useRoomStore((s) => s.leave);
  const serverNow = useRoomStore((s) => s.serverNow);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");
  const [editorError, setEditorError] = useState<EditorError | null>(null);
  const [running, setRunning] = useState(false);
  const [source, setSource] = useState("");
  const [scoresOpen, setScoresOpen] = useState(false);
  const [connClosed, setConnClosed] = useState(false);

  const identity = useMemo(() => loadIdentity(code), [code]);
  const playerId = identity?.playerId ?? null;

  const onError = useCallback(
    (errCode: string, message: string, line?: number, column?: number) => {
      // Prefer the structured line from the server; fall back to parsing the
      // message text (older servers / daily-style messages embed it).
      const lineMatch = /第\s*(\d+)\s*行/.exec(message);
      const lineNum = line ?? (lineMatch ? Number(lineMatch[1]) : undefined);
      const store = useRoomStore.getState();
      const isDrawer =
        !!store.room?.round && store.room.round.drawerId === store.identity?.playerId;
      if (isDrawer && store.room?.phase === "drawing") {
        setEditorError({ message, line: lineNum });
        setRunning(false);
      }
      void errCode;
      void column;
      toast(message, "error");
    },
    [toast],
  );

  const onKicked = useCallback(
    (reason: string) => {
      toast(reason || "你被房主移出了房间", "error");
      navigate("/", { replace: true });
    },
    [toast, navigate],
  );

  // Terminal WS close: room gone / token invalid → leave; exhausted retries or
  // other fatal → show a recoverable "disconnected" overlay (review S2).
  const onTerminal = useCallback(
    (code: number) => {
      if (code === 4404) {
        toast("房间已不存在，可能已经散场。", "error");
        navigate("/", { replace: true });
        return;
      }
      if (code === 4401) {
        toast("身份已失效，请重新加入房间。", "error");
        navigate("/", { replace: true });
        return;
      }
      setConnClosed(true);
    },
    [toast, navigate],
  );

  useEffect(() => {
    if (!identity) {
      toast("请先从首页加入一个房间。", "error");
      navigate("/", { replace: true });
      return;
    }
    let cancelled = false;
    api
      .getRoom(code)
      .then((brief) => {
        if (cancelled) return;
        if (brief.phase === "lobby") {
          navigate(`/lobby/${code}`, { replace: true });
          return;
        }
        connect(identity, { onError, onKicked, onTerminal });
        setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setErrMsg(errorMessage(err, "房间不存在"));
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // initialize editor draft once identity known
  useEffect(() => {
    if (playerId) setSource(loadDraft(`room:${code}:${playerId}`) ?? "");
  }, [code, playerId]);

  // If the room falls back to lobby (play_again), return to lobby.
  useEffect(() => {
    if (room && room.phase === "lobby") {
      navigate(`/lobby/${code}`, { replace: true });
    }
  }, [room, code, navigate]);

  // Clear the running flag when a new canvas run arrives.
  const lastRunIdRef = useRef<number>(-1);
  useEffect(() => {
    const rid = room?.round?.canvas.runId ?? -1;
    if (rid !== lastRunIdRef.current) {
      lastRunIdRef.current = rid;
      setRunning(false);
      setEditorError(null);
    }
  }, [room?.round?.canvas.runId]);

  const self = room?.players.find((p) => p.id === playerId) ?? null;
  const isHost = !!(room && playerId && room.hostId === playerId);
  const isDrawer = !!(room?.round && playerId && room.round.drawerId === playerId);

  const handleSourceChange = (next: string) => {
    setSource(next);
    if (playerId) saveDraft(`room:${code}:${playerId}`, next);
  };

  const run = (src: string) => {
    if (running) return;
    setEditorError(null);
    setRunning(true);
    send({ type: "run_program", source: src });
    window.setTimeout(() => setRunning(false), 8000);
  };

  const leaveToHome = () => {
    leave();
    navigate("/", { replace: true });
  };

  const reconnect = () => {
    if (!identity) {
      navigate("/", { replace: true });
      return;
    }
    setConnClosed(false);
    connect(identity, { onError, onKicked, onTerminal });
  };

  if (status === "error") {
    return (
      <SceneStage variant="studio" dim contained={false}>
        <div className="mx-auto flex min-h-[100dvh] w-full max-w-[720px] flex-col px-4 sm:px-6">
          <header className="py-4">
            <Brand />
          </header>
          <main className="flex flex-1 items-center">
            <div className="w-full">
              <DialoguePanel
                name="阿龟"
                actions={
                  <ChoiceButton icon={<ArrowLeft size={17} />} onClick={() => navigate("/")}>
                    回到首页
                  </ChoiceButton>
                }
              >
                找不到这间画室：{errMsg}。它可能已经散场，或者房间码不对。
              </DialoguePanel>
            </div>
          </main>
        </div>
      </SceneStage>
    );
  }

  if (status === "loading" || !room || !room.round) {
    return (
      <SceneStage variant="studio" dim contained={false}>
        <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 text-mist/60">
          <Loader2 size={26} className="animate-spin text-indigo-300" />
          <span className="font-serif text-[15px]">正在推开画室的门…</span>
        </div>
      </SceneStage>
    );
  }

  return (
    <SceneStage variant="studio" dim contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1240px] flex-col px-3 pb-3 sm:px-5">
        {connState === "reconnecting" && (
          <div className="flex items-center justify-center gap-2 rounded-b-md bg-heart/15 px-3 py-1.5 text-[12px] text-pink-200">
            <WifiOff size={13} /> 连接断开，正在重连…
          </div>
        )}
        <RoomHUD
          room={room}
          isHost={isHost}
          playerId={playerId}
          serverNow={serverNow}
          scoresOpen={scoresOpen}
          onToggleScores={() => setScoresOpen((v) => !v)}
        />

        <div className="grid flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[minmax(0,1fr)_460px]">
          <StageArea room={room} />

          <div className="min-w-0">
            {isDrawer ? (
              <DrawerPanel
                room={room}
                round={room.round!}
                source={source}
                running={running}
                editorError={editorError}
                onChangeSource={handleSourceChange}
                onRun={run}
                onClear={() => send({ type: "clear_canvas" })}
                onReroll={() => send({ type: "reroll_word" })}
                onSkip={isHost ? () => send({ type: "skip_round" }) : undefined}
              />
            ) : (
              <GuesserPanel room={room} round={room.round!} playerId={playerId} send={send} />
            )}
          </div>
        </div>
      </div>

      {room.phase === "round_end" && (
        <RoundEndOverlay
          room={room}
          isHost={isHost}
          serverNow={serverNow}
          onNext={() => send({ type: "next_round" })}
        />
      )}

      {room.phase === "game_over" && (
        <GameOverOverlay
          room={room}
          isHost={isHost}
          onPlayAgain={() => send({ type: "play_again" })}
          onHome={leaveToHome}
        />
      )}

      {connClosed && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-[rgba(10,14,22,0.74)] backdrop-blur-sm" />
          <div className="relative z-10 w-full max-w-md rounded-card border border-indigo/25 bg-[rgba(26,32,44,0.97)] p-6 shadow-dialogue animate-fade-up">
            <div className="mb-2 flex items-center gap-2 text-pink-200">
              <WifiOff size={18} />
              <h2 className="font-serif text-[20px] font-medium text-mist">连接已断开</h2>
            </div>
            <p className="font-serif text-[14px] leading-[1.8] text-mist/70">
              与画室的连接中断了，可能是网络问题或房间已经关闭。可以尝试重新连接，或返回首页重新加入。
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" onClick={reconnect}>
                <RefreshCw size={15} /> 重新连接
              </Button>
              <Button onClick={leaveToHome}>
                <Home size={15} /> 返回首页
              </Button>
            </div>
          </div>
        </div>
      )}
    </SceneStage>
  );
}

// ---------------- HUD ----------------

function RoomHUD({
  room,
  isHost,
  playerId,
  serverNow,
  scoresOpen,
  onToggleScores,
}: {
  room: RoomState;
  isHost: boolean;
  playerId: string | null;
  serverNow: () => number;
  scoresOpen: boolean;
  onToggleScores: () => void;
}) {
  const remaining = useCountdown(
    room.phase === "drawing" ? room.round?.endsAt ?? null : null,
    serverNow,
  );
  const totalMs = (room.settings.roundSeconds || 90) * 1000;
  const ratio = Math.max(0, Math.min(1, remaining / totalMs));
  const urgent = room.phase === "drawing" && remaining <= 10000;

  const roundLabel = room.round
    ? `第 ${room.round.number} / ${room.round.totalRounds} 轮`
    : `第 ${Math.max(1, room.roundNumber)} / ${room.totalRounds} 轮`;

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="flex items-center gap-2">
        <Brand size={28} subtitle={false} />
        <span className="hidden h-5 w-px bg-indigo/20 sm:block" />
        <Pill mono className="hidden sm:inline-flex">
          {room.code}
        </Pill>
      </div>

      <span className="font-sans text-[13px] text-mist/70">{roundLabel}</span>

      {/* Timer */}
      <div className="order-last flex w-full items-center gap-3 sm:order-none sm:ml-2 sm:w-auto">
        <div
          className={cn(
            "flex items-center gap-1.5 font-sans text-[22px] font-bold tabular-nums",
            urgent ? "text-pink-300 animate-soft-pulse" : "text-mist",
          )}
          aria-live="off"
        >
          <Clock size={18} className={urgent ? "text-pink-300" : "text-mist/50"} />
          {room.phase === "drawing" ? formatClock(remaining) : "--:--"}
        </div>
        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-night/60 sm:w-32">
          <div
            className={cn("h-full rounded-full transition-[width] duration-300", urgent ? "bg-heart" : "bg-indigo")}
            style={{ width: `${ratio * 100}%` }}
          />
        </div>
      </div>

      {/* Scores (desktop) */}
      <div className="ml-auto hidden items-center gap-1.5 xl:flex">
        {room.players.map((p, i) => (
          <ScoreBadge key={p.id} player={p} color={AVATAR_COLORS[i % AVATAR_COLORS.length]} isSelf={p.id === playerId} />
        ))}
      </div>

      {/* Scores toggle (mobile / tablet) */}
      <button
        type="button"
        onClick={onToggleScores}
        className="ml-auto inline-flex items-center gap-1 rounded-md border border-indigo/25 bg-night/50 px-2.5 py-1.5 text-[12px] text-mist/75 xl:hidden"
        aria-expanded={scoresOpen}
      >
        <Trophy size={13} /> 分数 {scoresOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>

      {scoresOpen && (
        <div className="order-last flex w-full flex-wrap gap-1.5 rounded-md border border-indigo/20 bg-night/50 p-2 xl:hidden">
          {room.players.map((p, i) => (
            <ScoreBadge key={p.id} player={p} color={AVATAR_COLORS[i % AVATAR_COLORS.length]} isSelf={p.id === playerId} />
          ))}
        </div>
      )}
      {isHost && <span className="sr-only">你是房主</span>}
    </header>
  );
}

function ScoreBadge({
  player,
  color,
  isSelf,
}: {
  player: PlayerView;
  color: string;
  isSelf: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[12px] transition",
        player.isDrawer
          ? "border-indigo/60 bg-indigo/25 text-mist shadow-nameplate"
          : "border-indigo/15 bg-night/40 text-mist/70",
        !player.connected && "opacity-45",
        isSelf && "ring-1 ring-white/20",
      )}
      title={`${player.nickname}${player.isDrawer ? "（本轮程序员）" : ""}`}
    >
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
      <span className="max-w-[80px] truncate">{player.nickname}</span>
      <span className="font-sans font-bold tabular-nums text-mist">{player.score}</span>
      {player.hasGuessed && <Check size={12} className="text-trust" />}
      {player.isDrawer && <Crown size={11} className="text-indigo-200" />}
    </span>
  );
}

// ---------------- Stage ----------------

function StageArea({ room }: { room: RoomState }) {
  const round = room.round;
  const canvas = round?.canvas;
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="relative mx-auto w-full max-w-[640px] lg:max-w-none">
        <TurtleCanvas
          strokes={canvas?.strokes ?? []}
          runId={canvas?.runId ?? 0}
          showGrid
          label={`第 ${round?.number ?? 1} 轮画布`}
        />
        {room.phase === "drawing" && round && (
          <div className="absolute right-3 top-3 rounded-full bg-night/70 px-2.5 py-1 text-[11px] text-mist/70 backdrop-blur">
            <span className="text-trust">●</span> {round.drawerNickname} 正在画
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[12px] text-mist/45">
        <span>指令数 {canvas?.commandCount ?? 0}</span>
        {round && (
          <>
            <span className="text-mist/20">·</span>
            <span>{round.wordLength} 个字</span>
            <span className="text-mist/20">·</span>
            <span>{round.wordCategory}</span>
          </>
        )}
        {canvas && canvas.warnings.length > 0 && (
          <span className="text-amber-300/80">· {canvas.warnings[0]}</span>
        )}
      </div>
    </section>
  );
}

// ---------------- Drawer panel ----------------

function DrawerPanel({
  room,
  round,
  source,
  running,
  editorError,
  onChangeSource,
  onRun,
  onClear,
  onReroll,
  onSkip,
}: {
  room: RoomState;
  round: RoundView;
  source: string;
  running: boolean;
  editorError: EditorError | null;
  onChangeSource: (s: string) => void;
  onRun: (s: string) => void;
  onClear: () => void;
  onReroll: () => void;
  onSkip?: () => void;
}) {
  const word = round.word;
  return (
    <div className="flex flex-col gap-3">
      <InfoCard
        title={
          <span className="flex items-center gap-2">
            <Eye size={15} className="text-indigo-300" /> 你的秘密词
          </span>
        }
        subtitle="只有你能看到它。把它画出来，别直接说出来。"
      >
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="font-serif text-[32px] font-medium leading-tight text-mist">
              {word ?? "……"}
            </div>
            <div className="mt-1 flex items-center gap-2 text-[12px] text-mist/55">
              <span>{round.wordCategory}</span>
              <span className="text-amber-300/80">{starString(round.wordDifficulty)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onReroll}
            disabled={round.mulligansLeft <= 0}
            className="btn btn-sm shrink-0"
            title={round.mulligansLeft > 0 ? "换一个词" : "没有换词次数了"}
          >
            <RefreshCw size={13} /> 换词（剩 {round.mulligansLeft} 次）
          </button>
        </div>
      </InfoCard>

      <div className="glass p-3">
        <TurtleEditor
          value={source}
          onChange={onChangeSource}
          onRun={onRun}
          running={running}
          maxCommands={room.settings.maxCommands}
          allowMacros={room.settings.allowMacros}
          error={editorError}
          onClear={onClear}
          helperText="服务端会按龟语规则执行。运行结果会同步给所有猜词者。"
        />
      </div>

      {onSkip && (
        <Button size="sm" variant="ghost" onClick={onSkip} className="self-start">
          <SkipForward size={13} /> 跳过本轮
        </Button>
      )}
    </div>
  );
}

// ---------------- Guesser panel ----------------

function GuesserPanel({
  room,
  round,
  playerId,
  send,
}: {
  room: RoomState;
  round: RoundView;
  playerId: string | null;
  send: (msg: { type: "guess"; text: string }) => void;
}) {
  const [text, setText] = useState("");
  const [shake, setShake] = useState(false);
  const composing = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastGuess = useRoomStore((s) => s.lastGuess);

  const self = room.players.find((p) => p.id === playerId);
  const hasGuessed = self?.hasGuessed ?? false;
  const canGuess = room.phase === "drawing" && !hasGuessed;

  // Autofocus on desktop when it's time to guess.
  useEffect(() => {
    if (!canGuess) return;
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 900px)").matches) {
      inputRef.current?.focus();
    }
  }, [canGuess, round.number]);

  // Shake on an incorrect private result.
  useEffect(() => {
    if (lastGuess && !lastGuess.correct) {
      setShake(true);
      const id = window.setTimeout(() => setShake(false), 220);
      return () => window.clearTimeout(id);
    }
  }, [lastGuess]);

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || !canGuess) return;
    send({ type: "guess", text: trimmed });
    setText("");
  };

  const recent = round.guesses.slice(-20);

  return (
    <div className="flex flex-col gap-3">
      <InfoCard
        title={
          <span className="flex items-center gap-2">
            <Lightbulb size={15} className="text-amber-300" /> 线索
          </span>
        }
        subtitle={`${round.wordLength} 个字 · ${round.wordCategory}`}
      >
        <p className="font-serif text-[15px] leading-[1.7] text-mist/80">
          {round.hint ?? "线索还没浮现……先看看画面，或者等一会儿。"}
        </p>
      </InfoCard>

      {hasGuessed ? (
        <div className="flex items-center gap-2 rounded-card border border-trust/40 bg-trust/10 px-4 py-3 font-sans text-[14px] text-emerald-200">
          <Check size={16} /> 猜中了！等其他人，或者等这轮结束。
        </div>
      ) : (
        <div className={cn("glass p-3", shake && "animate-shake")}>
          <label htmlFor="guess-input" className="mb-1.5 block text-[12px] text-mist/55">
            输入你的猜测
          </label>
          <div className="flex gap-2">
            <input
              id="guess-input"
              ref={inputRef}
              className="field"
              value={text}
              disabled={!canGuess}
              maxLength={32}
              placeholder={canGuess ? "我猜是……" : "等待开始…"}
              onChange={(e) => setText(e.target.value)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !composing.current) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <Button variant="primary" onClick={submit} disabled={!canGuess || !text.trim()}>
              <Send size={15} /> 猜
            </Button>
          </div>
        </div>
      )}

      <div className="glass min-h-[120px] p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-sans text-[12px] uppercase tracking-label text-mist/45">错误猜测</span>
          <span className="text-[11px] text-mist/35">最近 {recent.length} 条</span>
        </div>
        <div className="thin-scroll max-h-[220px] overflow-y-auto">
          {recent.length === 0 ? (
            <p className="py-3 text-center font-serif text-[13px] text-mist/35">
              还没有人猜错。你可以先试试。
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {recent
                .slice()
                .reverse()
                .map((g) => (
                  <li
                    key={g.id}
                    className={cn(
                      "flex items-baseline gap-2 rounded px-2 py-1 text-[13px]",
                      g.playerId === playerId ? "bg-heart/10 text-pink-200" : "text-mist/65",
                    )}
                  >
                    <span className="shrink-0 font-sans font-bold text-mist/80">{g.nickname}</span>
                    <span className="text-mist/30">：</span>
                    <span className="min-w-0 break-words">{g.text}</span>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------- Round end overlay ----------------

function RoundEndOverlay({
  room,
  isHost,
  serverNow,
  onNext,
}: {
  room: RoomState;
  isHost: boolean;
  serverNow: () => number;
  onNext: () => void;
}) {
  const last = room.lastRound;
  const remaining = useCountdown(room.roundEndsAt, serverNow);
  const seconds = Math.max(0, Math.ceil(remaining / 1000));

  const reasonText =
    last?.reason === "skipped"
      ? "本轮被房主跳过了。"
      : last?.reason === "all_guessed"
        ? "所有人都猜中了，漂亮。"
        : "时间到，本轮结束了。";

  const deltaFor = (id: string) => last?.deltas.find((d) => d.playerId === id)?.delta ?? 0;

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-5">
      <div className="mx-auto w-full max-w-[960px] animate-fade-up">
        <DialoguePanel
          name="阿龟"
          actions={
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              {isHost ? (
                <ChoiceButton variant="primary" icon={<RotateCw size={17} />} onClick={onNext}>
                  下一轮
                </ChoiceButton>
              ) : (
                <div className="flex flex-1 items-center justify-center gap-2 rounded-btn border border-indigo/20 bg-night/40 px-4 py-3 text-[14px] text-mist/70">
                  <Loader2 size={15} className="animate-spin text-indigo-300" />
                  {seconds} 秒后自动继续
                </div>
              )}
            </div>
          }
        >
          <div className="flex flex-wrap items-baseline gap-2 text-mist">
            <span>{reasonText}</span>
            {last && (
              <>
                <span className="text-mist/60">答案是</span>
                <span className="font-serif text-[24px] font-medium text-mist">「{last.word}」</span>
              </>
            )}
          </div>
          {last && (
            <div className="mt-3 flex flex-col gap-1.5">
              {last.correctGuesserIds.length === 0 ? (
                <p className="text-[13px] text-mist/50">这一轮没有人猜中。</p>
              ) : (
                <p className="text-[13px] text-mist/60">
                  猜中者：
                  {last.correctGuesserIds
                    .map((id) => room.players.find((p) => p.id === id)?.nickname ?? "某人")
                    .join("、")}
                </p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {room.players.map((p) => {
                  const d = deltaFor(p.id);
                  return (
                    <span
                      key={p.id}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px]",
                        d > 0 ? "border-trust/40 text-emerald-200" : "border-indigo/15 text-mist/50",
                      )}
                    >
                      {p.nickname}
                      <span className="font-bold tabular-nums">{d > 0 ? `+${d}` : "+0"}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </DialoguePanel>
      </div>
    </div>
  );
}

// ---------------- Game over overlay ----------------

function GameOverOverlay({
  room,
  isHost,
  onPlayAgain,
  onHome,
}: {
  room: RoomState;
  isHost: boolean;
  onPlayAgain: () => void;
  onHome: () => void;
}) {
  const { toast } = useToast();
  const ranked = useMemo(
    () => room.players.slice().sort((a, b) => b.score - a.score),
    [room.players],
  );
  const lastCanvas = room.round?.canvas;

  const share = async () => {
    const lines = ["龟画 · 本局终章"];
    ranked.forEach((p, i) => {
      lines.push(`${i + 1}. ${p.nickname} — ${p.score} 分`);
    });
    lines.push("来 龟画 用代码画画 → /");
    const ok = await copyText(lines.join("\n"));
    toast(ok ? "战绩已复制" : "复制失败，请手动选择文本", ok ? "success" : "error");
  };

  const shareArtwork = async () => {
    if (!room.round) return;
    const text = buildResultShareText({
      word: room.round.word ?? "神秘画作",
      category: room.round.wordCategory,
      drawerName: room.round.drawerNickname,
      correctCount: room.lastRound?.correctGuesserIds.length ?? 0,
      roundNumber: room.round.number,
      totalRounds: room.round.totalRounds,
    });
    const ok = await copyText(text);
    toast(ok ? "分享文案已复制" : "复制失败", ok ? "success" : "error");
  };

  const finalWord = room.round?.word;
  void slugFilename;
  void finalWord;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-[rgba(10,14,22,0.78)] backdrop-blur-sm" />
      <div className="relative z-10 flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-card border border-indigo/25 bg-[rgba(26,32,44,0.97)] shadow-dialogue animate-fade-up">
        <div className="flex items-center gap-2 border-b border-indigo/15 px-6 py-4">
          <Trophy size={20} className="text-amber-300" />
          <h2 className="font-serif text-[24px] font-medium text-mist">本局终章</h2>
        </div>
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_200px]">
            <div className="flex flex-col gap-2">
              {ranked.map((p, i) => (
                <SlotCard
                  key={p.id}
                  thumbnail={
                    <div
                      className="flex h-full w-full items-center justify-center font-serif text-[20px] text-white"
                      style={{ backgroundColor: AVATAR_COLORS[room.players.indexOf(p) % AVATAR_COLORS.length] }}
                    >
                      {i + 1}
                    </div>
                  }
                  title={p.nickname}
                  badge={
                    i === 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-indigo to-indigo-deep px-2 py-0.5 text-[11px] font-bold text-white">
                        <Crown size={11} /> 冠军
                      </span>
                    ) : undefined
                  }
                  meta={<span>{i === 0 ? "这一晚的绘图王" : `第 ${i + 1} 名`}</span>}
                  right={<span className="font-sans text-[18px] font-bold tabular-nums text-mist">{p.score}</span>}
                  selected={i === 0}
                />
              ))}
            </div>
            {lastCanvas && lastCanvas.strokes.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-[12px] text-mist/45">最后一幅作品</span>
                <TurtleCanvas
                  strokes={lastCanvas.strokes}
                  runId={lastCanvas.runId}
                  animate
                  label="最后一幅作品"
                />
                {room.round && (
                  <span className="text-center font-serif text-[13px] text-mist/60">
                    「{room.round.word ?? "??"}」
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-indigo/15 px-5 py-4">
          {isHost ? (
            <Button variant="primary" onClick={onPlayAgain}>
              <RefreshCw size={15} /> 再来一局
            </Button>
          ) : (
            <span className="text-[13px] text-mist/50">等房主决定是否再来一局…</span>
          )}
          <Button onClick={onHome}>
            <Home size={15} /> 返回首页
          </Button>
          <Button variant="ghost" onClick={share}>
            <Share2 size={15} /> 复制战绩
          </Button>
          {lastCanvas && lastCanvas.strokes.length > 0 && (
            <Button variant="ghost" onClick={shareArtwork}>
              <Share2 size={15} /> 分享作品
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
