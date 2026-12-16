import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Copy,
  Link2,
  Crown,
  LogOut,
  Play,
  UserX,
  Check,
  Loader2,
  ArrowLeft,
  WifiOff,
} from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { DialoguePanel } from "@/components/ui/DialoguePanel";
import { ChoiceButton } from "@/components/ui/ChoiceButton";
import { Button } from "@/components/ui/Button";
import { Pill } from "@/components/ui/Pill";
import { SlotCard } from "@/components/ui/InfoCard";
import { Stepper } from "@/components/ui/Stepper";
import { useToast } from "@/components/ui/Toast";
import { Brand } from "@/components/Brand";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { api, errorMessage } from "@/lib/api";
import { copyText } from "@/lib/format";
import { clearIdentity, loadIdentity } from "@/lib/storage";
import { useRoomStore } from "@/store/room";
import type { MetaResponse, PlayerView, RoomSettings, WordPack } from "@/lib/types";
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

export function LobbyPage() {
  useDocumentTitle("大厅");
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();

  const identity = useMemo(() => loadIdentity(code), [code]);
  const room = useRoomStore((s) => s.room);
  const connState = useRoomStore((s) => s.connState);
  const connect = useRoomStore((s) => s.connect);
  const send = useRoomStore((s) => s.send);
  const leave = useRoomStore((s) => s.leave);

  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");
  const [copied, setCopied] = useState<"code" | "link" | null>(null);

  // Redirect / validate on mount.
  useEffect(() => {
    if (!identity) {
      toast("请先从首页加入一个房间。", "error");
      navigate("/", { replace: true });
      return;
    }
    let cancelled = false;
    api
      .getMeta()
      .then((m) => !cancelled && setMeta(m))
      .catch(() => undefined);

    api
      .getRoom(code)
      .then((brief) => {
        if (cancelled) return;
        if (brief.phase !== "lobby") {
          navigate(`/room/${code}`, { replace: true });
          return;
        }
        connect(identity, {
          onError: (c, message) => toast(`${message}${c ? `（${c}）` : ""}`, "error"),
          onKicked: (reason) => {
            toast(reason || "你被房主移出了房间", "error");
            navigate("/", { replace: true });
          },
        });
        setPhase("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setErrMsg(errorMessage(err, "房间不存在"));
        setPhase("error");
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // If the game starts while we're in the lobby, jump into the room.
  useEffect(() => {
    if (room && room.phase !== "lobby") {
      navigate(`/room/${code}`, { replace: true });
    }
  }, [room, code, navigate]);

  const playerId = identity?.playerId ?? null;
  const self = room?.players.find((p) => p.id === playerId) ?? null;
  const isHost = !!(room && playerId && room.hostId === playerId);
  const onlineCount = room?.players.filter((p) => p.connected).length ?? 0;
  const canStart = isHost && onlineCount >= 2;
  const maxPlayers = meta?.limits.maxPlayers ?? 8;

  const copyCode = async () => {
    const ok = await copyText(code);
    if (ok) {
      setCopied("code");
      toast("房间码已复制", "success");
      window.setTimeout(() => setCopied(null), 1800);
    } else {
      toast("复制失败，请手动选择房间码。", "error");
    }
  };

  const copyLink = async () => {
    const link = `${window.location.origin}/?room=${code}`;
    const ok = await copyText(link);
    if (ok) {
      setCopied("link");
      toast("邀请链接已复制", "success");
      window.setTimeout(() => setCopied(null), 1800);
    } else {
      toast(`复制失败，请手动复制：${link}`, "error");
    }
  };

  const handleLeave = () => {
    leave();
    navigate("/", { replace: true });
  };

  const startGame = () => {
    if (!canStart) return;
    send({ type: "start_game" });
  };

  // ---- Error / validation screens ----
  if (phase === "error") {
    return (
      <SceneStage variant="studio" contained={false}>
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
                这间画室的门打不开了：{errMsg}。也许房间码写错了，或者它已经散场了。
              </DialoguePanel>
            </div>
          </main>
        </div>
      </SceneStage>
    );
  }

  const loading = phase === "loading" || (phase === "ready" && !room);

  return (
    <SceneStage variant="studio" contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
        <header className="flex flex-wrap items-center gap-3 py-4">
          <Brand size={32} />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyCode}
              className="group inline-flex items-center gap-2 rounded-btn border border-indigo/30 bg-night/50 px-3 py-1.5 transition hover:border-indigo/60 hover:bg-indigo/15"
              title="点击复制房间码"
            >
              <span className="font-sans text-[11px] uppercase tracking-label text-mist/45">房间码</span>
              <span className="font-mono text-[18px] font-bold tracking-[0.22em] text-mist">{code}</span>
              {copied === "code" ? (
                <Check size={15} className="text-trust" />
              ) : (
                <Copy size={14} className="text-mist/40 group-hover:text-mist/70" />
              )}
            </button>
            <Button size="sm" variant="ghost" onClick={copyLink}>
              {copied === "link" ? <Check size={14} className="text-trust" /> : <Link2 size={14} />}
              复制邀请链接
            </Button>
          </div>
          {connState === "reconnecting" && (
            <Pill tone="heart" icon={<WifiOff size={13} />} className="ml-auto">
              重连中…
            </Pill>
          )}
        </header>

        {loading ? (
          <LoadingLobby />
        ) : (
          <main className="flex flex-1 flex-col gap-6 pb-28 lg:pb-6">
            <div className="grid flex-1 grid-cols-1 gap-6 lg:grid-cols-3">
              {/* Left: seats */}
              <section className="lg:col-span-2">
                <SectionTitle
                  title="入座画师"
                  aside={
                    <span className="text-[12px] text-mist/45">
                      {room!.players.length} / {maxPlayers} 已入座
                    </span>
                  }
                />
                <div className="mt-3 flex flex-col gap-2">
                  {room!.players.map((p, i) => (
                    <PlayerSlot
                      key={p.id}
                      player={p}
                      color={AVATAR_COLORS[i % AVATAR_COLORS.length]}
                      isSelf={p.id === playerId}
                      canKick={isHost && p.id !== playerId}
                      onKick={() => send({ type: "kick_player", playerId: p.id })}
                    />
                  ))}
                  {Array.from({ length: Math.max(0, maxPlayers - room!.players.length) }).map(
                    (_, i) => (
                      <SlotCard key={`empty-${i}`} isEmpty emptyLabel="等待画师入座…" />
                    ),
                  )}
                </div>
              </section>

              {/* Right: settings */}
              <aside className="lg:col-span-1">
                <SectionTitle title="画室设置" />
                <SettingsPanel
                  className="mt-3"
                  settings={room!.settings}
                  editable={isHost}
                  meta={meta}
                  onChange={(patch) => send({ type: "set_settings", settings: patch })}
                />
              </aside>
            </div>

            {/* Bottom dialogue — the primary action is duplicated into a fixed
                bottom bar on phones so 开始游戏 stays reachable with 8 seats. */}
            <div className="mx-auto mt-auto w-full max-w-[960px]">
              <DialoguePanel
                name="阿龟"
                actions={
                  <div className="hidden w-full lg:block">
                    {isHost ? (
                      <ChoiceButton
                        variant="primary"
                        icon={canStart ? <Play size={18} /> : <Loader2 size={18} />}
                        disabled={!canStart}
                        description={
                          canStart
                            ? `${onlineCount} 位画师在线，随时可以开始`
                            : "至少需要 2 位在线画师才能开始"
                        }
                        onClick={startGame}
                      >
                        开始游戏
                      </ChoiceButton>
                    ) : (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <div className="flex flex-1 items-center gap-2 rounded-btn border border-indigo/15 bg-night/40 px-4 py-3 text-[14px] text-mist/60">
                          <Loader2 size={16} className="animate-spin text-indigo-300" />
                          等待房主开始…
                        </div>
                      </div>
                    )}
                  </div>
                }
              >
                {isHost
                  ? onlineCount < 2
                    ? "画室还空着。把房间码发给朋友，等第二位画师入座，我们就能开始了。"
                    : `人都到齐得差不多了，${onlineCount} 位画师在等。开始后每人为大家画一次。`
                  : "找个位置坐下吧。房主说开始的时候，灯就会亮起来。"}
              </DialoguePanel>
              <div className="mt-3 flex justify-center">
                <Button variant="danger" size="sm" onClick={handleLeave}>
                  <LogOut size={14} /> 离开房间
                </Button>
              </div>
            </div>

            {/* Phone-only pinned action bar (keeps 开始游戏 in the first screen). */}
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-indigo/20 bg-[rgba(26,32,44,0.92)] px-3 py-2 backdrop-blur lg:hidden">
              {isHost ? (
                <div>
                  <button
                    type="button"
                    onClick={startGame}
                    disabled={!canStart}
                    className="btn btn-primary w-full justify-center"
                  >
                    <Play size={16} /> 开始游戏
                  </button>
                  {!canStart && (
                    <p className="mt-1 text-center text-[11px] text-mist/45">
                      至少需要 2 位在线画师才能开始
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-center gap-2 rounded-btn border border-indigo/15 bg-night/40 px-4 py-2.5 text-[13px] text-mist/60">
                  <Loader2 size={15} className="animate-spin text-indigo-300" /> 等待房主开始…
                </div>
              )}
            </div>
          </main>
        )}
      </div>
    </SceneStage>
  );
}

function SectionTitle({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between border-b border-indigo/15 pb-2">
      <h2 className="font-serif text-[20px] font-medium text-mist">{title}</h2>
      {aside}
    </div>
  );
}

function PlayerSlot({
  player,
  color,
  isSelf,
  canKick,
  onKick,
}: {
  player: PlayerView;
  color: string;
  isSelf: boolean;
  canKick: boolean;
  onKick: () => void;
}) {
  return (
    <SlotCard
      thumbnail={
        <div
          className="flex h-full w-full items-center justify-center font-serif text-[22px] font-medium text-white"
          style={{ backgroundColor: color }}
        >
          {player.nickname.slice(0, 1)}
        </div>
      }
      title={
        <span className="inline-flex items-center gap-2">
          {player.nickname}
          {isSelf && <span className="text-[11px] font-normal text-indigo-300">（你）</span>}
        </span>
      }
      badge={
        player.isHost ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo/25 px-2 py-0.5 text-[11px] font-bold text-indigo-200">
            <Crown size={11} /> 房主
          </span>
        ) : undefined
      }
      subtitle={player.isHost ? "这间画室的负责人" : "画师"}
      meta={
        <span className="inline-flex items-center gap-1.5">
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              player.connected ? "bg-trust" : "bg-mist/30",
            )}
          />
          {player.connected ? "在线" : "离线"}
        </span>
      }
      right={
        canKick ? (
          <button
            type="button"
            onClick={onKick}
            aria-label={`移出 ${player.nickname}`}
            className="rounded-md p-2 text-mist/35 transition hover:bg-heart/15 hover:text-pink-300"
            title="移出房间"
          >
            <UserX size={16} />
          </button>
        ) : undefined
      }
    />
  );
}

function SettingsPanel({
  settings,
  editable,
  meta,
  className,
  onChange,
}: {
  settings: RoomSettings;
  editable: boolean;
  meta: MetaResponse | null;
  className?: string;
  onChange: (patch: Partial<RoomSettings>) => void;
}) {
  const packs = meta?.wordPacks ?? [
    { id: "classic" as WordPack, name: "经典混合", description: "简单到困难都有", count: 60 },
    { id: "easy" as WordPack, name: "轻松上手", description: "一看就会画", count: 30 },
    { id: "geek" as WordPack, name: "程序员梗", description: "懂的都懂", count: 30 },
  ];

  const [customText, setCustomText] = useState(settings.customWords.join("\n"));
  const [editingCustom, setEditingCustom] = useState(false);
  useEffect(() => {
    if (!editingCustom) setCustomText(settings.customWords.join("\n"));
  }, [settings.customWords, editingCustom]);

  const commitCustom = () => {
    setEditingCustom(false);
    const words = customText
      .split(/[\n,，]/)
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 50);
    onChange({ customWords: words });
  };

  return (
    <div className={cn("glass flex flex-col gap-4 p-4", className)}>
      <SettingRow label="回合时长" hint={editable ? `${settings.roundSeconds} 秒` : undefined}>
        {editable ? (
          <Stepper
            value={settings.roundSeconds}
            min={30}
            max={180}
            step={15}
            ariaLabel="回合时长"
            onChange={(v) => onChange({ roundSeconds: v })}
          />
        ) : (
          <SettingValue>{settings.roundSeconds} 秒</SettingValue>
        )}
      </SettingRow>

      <SettingRow label="指令上限" hint={editable ? `${settings.maxCommands} 条` : undefined}>
        {editable ? (
          <Stepper
            value={settings.maxCommands}
            min={10}
            max={80}
            step={5}
            ariaLabel="指令上限"
            onChange={(v) => onChange({ maxCommands: v })}
          />
        ) : (
          <SettingValue>{settings.maxCommands} 条</SettingValue>
        )}
      </SettingRow>

      <SettingRow label="词库">
        {editable ? (
          <select
            value={settings.wordPack}
            onChange={(e) => onChange({ wordPack: e.target.value as WordPack })}
            className="field !py-2 text-[14px]"
          >
            {packs.map((pack) => (
              <option key={pack.id} value={pack.id}>
                {pack.name}
              </option>
            ))}
          </select>
        ) : (
          <SettingValue>{packs.find((p) => p.id === settings.wordPack)?.name ?? settings.wordPack}</SettingValue>
        )}
      </SettingRow>

      <SettingRow label="快捷图形" hint={settings.allowMacros ? "允许" : "禁用"}>
        {editable ? (
          <Toggle
            checked={settings.allowMacros}
            onChange={(v) => onChange({ allowMacros: v })}
            label="允许快捷图形"
          />
        ) : (
          <SettingValue>{settings.allowMacros ? "允许" : "禁用"}</SettingValue>
        )}
      </SettingRow>

      <SettingRow label="换词次数" hint={editable ? `${settings.mulligans} 次` : undefined}>
        {editable ? (
          <Stepper
            value={settings.mulligans}
            min={0}
            max={2}
            step={1}
            ariaLabel="换词次数"
            onChange={(v) => onChange({ mulligans: Math.round(v) })}
          />
        ) : (
          <SettingValue>{settings.mulligans} 次</SettingValue>
        )}
      </SettingRow>

      {editable ? (
        <div>
          <label className="mb-1.5 block text-[12px] text-mist/55">
            自定义词库（每行一个，留空使用内置词库，最多 50 个）
          </label>
          <textarea
            className="field thin-scroll min-h-[72px] resize-y font-sans text-[13px]"
            value={customText}
            onFocus={() => setEditingCustom(true)}
            onChange={(e) => setCustomText(e.target.value)}
            onBlur={commitCustom}
            placeholder="火箭&#10;灯塔&#10;海龟"
          />
        </div>
      ) : settings.customWords.length > 0 ? (
        <div>
          <span className="text-[12px] text-mist/45">自定义词库</span>
          <div className="mt-1 flex flex-wrap gap-1">
            {settings.customWords.map((w) => (
              <Pill key={w}>{w}</Pill>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="font-sans text-[13px] text-mist/80">{label}</div>
        {hint && <div className="text-[11px] text-mist/40">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function SettingValue({ children }: { children: ReactNode }) {
  return <span className="font-sans text-[14px] tabular-nums text-mist/85">{children}</span>;
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 rounded-full border transition",
        checked ? "border-indigo/60 bg-indigo/70" : "border-mist/20 bg-night/60",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-4.5 w-4.5 rounded-full bg-white transition-all",
          checked ? "left-[22px]" : "left-0.5",
        )}
        style={{ height: 18, width: 18 }}
      />
    </button>
  );
}

function LoadingLobby() {
  return (
    <main className="flex flex-1 flex-col gap-6 pb-6">
      <div className="grid flex-1 grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="skeleton mb-3 h-7 w-32" />
          <div className="flex flex-col gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton h-[88px] w-full rounded-card" />
            ))}
          </div>
        </div>
        <div>
          <div className="skeleton mb-3 h-7 w-24" />
          <div className="skeleton h-[320px] w-full rounded-card" />
        </div>
      </div>
      <div className="skeleton h-[140px] w-full rounded-card" />
    </main>
  );
}

// Keep a small helper for potential "leave on unmount" needs.
export function clearLobbyIdentity(code: string) {
  clearIdentity(code);
}
