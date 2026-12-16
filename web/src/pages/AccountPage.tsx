import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  History,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Mail,
  Monitor,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { DialoguePanel } from "@/components/ui/DialoguePanel";
import { Button } from "@/components/ui/Button";
import { Pill } from "@/components/ui/Pill";
import { Modal } from "@/components/ui/Modal";
import { TurtleCanvas } from "@/components/ui/TurtleCanvas";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { useToast } from "@/components/ui/Toast";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PasswordField, TextField, TotpField } from "@/components/auth/Fields";
import { api, ApiError } from "@/lib/api";
import { friendlyAuthError } from "@/lib/authErrors";
import { copyText, formatDateCN, formatDateShort, starString, timeAgo } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuthStore } from "@/store/auth";
import type {
  AccountStats,
  AuditEvent,
  GalleryItem,
  SessionInfo,
  Setup2faResponse,
  User,
} from "@/lib/types";

export function AccountPage() {
  useDocumentTitle("我的档案");
  const navigate = useNavigate();
  const { toast } = useToast();
  const user = useAuthStore((s) => s.user);
  const stats = useAuthStore((s) => s.stats);
  const recentWorks = useAuthStore((s) => s.recentWorks);
  const status = useAuthStore((s) => s.status);
  const loadError = useAuthStore((s) => s.error);
  const load = useAuthStore((s) => s.load);
  const logout = useAuthStore((s) => s.logout);
  const clear = useAuthStore((s) => s.clear);

  const [sessionsKey, setSessionsKey] = useState(0);
  const [auditKey, setAuditKey] = useState(0);
  const bumpSecurity = useCallback(() => {
    setSessionsKey((k) => k + 1);
    setAuditKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (status === "ready" && !user) {
      navigate("/login", { replace: true, state: { from: "/account" } });
    }
  }, [status, user, navigate]);

  const handleLogout = async () => {
    await logout();
    toast("已退出登录。", "success");
    navigate("/", { replace: true });
  };

  if (status === "loading" || (status === "ready" && !user)) {
    return <AccountSkeleton />;
  }

  if (status === "error" || !user) {
    return (
      <SceneStage variant="studio" contained={false}>
        <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
          <SiteHeader />
          <main className="flex flex-1 items-center justify-center pb-10">
            <div className="w-full max-w-[520px]">
              <DialoguePanel
                name="阿龟"
                actions={
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => void load()}>
                      <RefreshCw size={15} /> 重试
                    </Button>
                    <Button variant="ghost" onClick={() => navigate("/login", { state: { from: "/account" } })}>
                      去登录
                    </Button>
                  </div>
                }
              >
                档案室的门暂时打不开——{loadError ?? "网络异常"}。要再试一次吗？
              </DialoguePanel>
            </div>
          </main>
        </div>
      </SceneStage>
    );
  }

  const joinDays = Math.max(1, Math.floor((Date.now() - user.createdAt) / 86400000) + 1);

  return (
    <SceneStage variant="studio" contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
        <SiteHeader />
        <main className="flex flex-1 flex-col gap-5 pb-12">
          <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-serif text-[30px] font-medium leading-tight text-mist sm:text-[34px]">
                我的档案
              </h1>
              <p className="mt-1 font-serif text-[14px] leading-[1.8] text-mist/55">
                你在观测站的全部记录，都收在这几只抽屉里。
              </p>
            </div>
            <Button variant="ghost" onClick={() => void handleLogout()}>
              <LogOut size={15} /> 退出登录
            </Button>
          </header>

          <DialoguePanel name="阿龟" compact>
            欢迎回来，{user.username}。你来到观测站已经第 {joinDays} 天了。
            {stats && stats.gamesPlayed > 0
              ? `这一路画了 ${stats.gamesPlayed} 局，赢了 ${stats.gamesWon} 次。`
              : "这里还很安静，等你开第一局。"}
            下面的门闩与钥匙，都交给你自己照看。
          </DialoguePanel>

          <ProfileCard user={user} stats={stats} />

          <WorksCard works={recentWorks} />

          <div className="grid gap-5 lg:grid-cols-2">
            <ChangePasswordCard onChanged={bumpSecurity} />
            <TwoFactorCard user={user} onChanged={bumpSecurity} />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <SessionsCard
              reloadKey={sessionsKey}
              onCurrentRevoked={() => {
                clear();
                navigate("/", { replace: true });
              }}
              onChanged={bumpSecurity}
            />
            <AuditCard reloadKey={auditKey} />
          </div>

          <DangerCard
            user={user}
            onDeleted={() => {
              clear();
              navigate("/", { replace: true });
            }}
          />
        </main>
      </div>
      {/* logout helper is also reachable here; keep consistent spacing on mobile */}
      <span className="sr-only">账号设置</span>
    </SceneStage>
  );
}

// ---------------- shared card ----------------

function SectionCard({
  title,
  description,
  icon,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-card border border-indigo/20 bg-[rgba(26,32,44,0.72)] p-5 shadow-card backdrop-blur-md",
        className,
      )}
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          {icon && <span className="mt-0.5 shrink-0 text-indigo-300">{icon}</span>}
          <div className="min-w-0">
            <h2 className="font-sans text-[16px] font-bold leading-snug text-mist">{title}</h2>
            {description && (
              <p className="mt-1 font-sans text-[12px] leading-relaxed text-mist/50">{description}</p>
            )}
          </div>
        </div>
        {actions && <div className="shrink-0">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

function initialOf(name: string): string {
  const trimmed = name.trim();
  return trimmed ? Array.from(trimmed)[0].toUpperCase() : "?";
}

function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-md border border-heart/35 bg-heart/10 px-3 py-2 font-sans text-[13px] leading-snug text-pink-200"
    >
      <AlertCircle size={15} className="mt-0.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

// ---------------- profile + stats ----------------

function ProfileCard({ user, stats }: { user: User; stats: AccountStats | null }) {
  return (
    <SectionCard title="档案卡" icon={<KeyRound size={17} />}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-4">
          <span className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo to-indigo-deep font-serif text-[26px] font-medium text-white shadow-nameplate">
            {initialOf(user.username)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate font-sans text-[18px] font-bold text-mist">@{user.username}</span>
              <Pill tone={user.twoFactorEnabled ? "trust" : "default"} icon={<ShieldCheck size={12} />}>
                {user.twoFactorEnabled ? "已开启双重验证" : "未开启双重验证"}
              </Pill>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-sans text-[12px] text-mist/55">
              <span className="inline-flex items-center gap-1.5">
                <Mail size={13} /> {user.email}
              </span>
              <span>加入于 {formatDateCN(user.createdAt)}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <StatTile label="对局场次" value={stats?.gamesPlayed ?? 0} />
          <StatTile label="胜场" value={stats?.gamesWon ?? 0} tone="trust" />
          <StatTile label="总得分" value={stats?.totalScore ?? 0} tone="indigo" />
          <StatTile label="每日通过" value={stats?.dailyPassed ?? 0} />
          <StatTile
            label="最佳星级"
            value={stats ? starString(stats.bestDailyStars) : "☆☆☆"}
            tone="heart"
          />
        </div>
      </div>
    </SectionCard>
  );
}

function StatTile({ label, value, tone }: { label: string; value: ReactNode; tone?: "trust" | "indigo" | "heart" }) {
  const toneClass =
    tone === "trust"
      ? "text-emerald-200"
      : tone === "indigo"
        ? "text-indigo-200"
        : tone === "heart"
          ? "text-amber-200"
          : "text-mist";
  return (
    <div className="rounded-btn border border-indigo/15 bg-night/40 px-3 py-2.5">
      <div className="font-sans text-[11px] text-mist/45">{label}</div>
      <div className={cn("mt-0.5 font-sans text-[19px] font-bold tabular-nums", toneClass)}>{value}</div>
    </div>
  );
}

// ---------------- recent works ----------------

function WorksCard({ works }: { works: GalleryItem[] }) {
  return (
    <SectionCard
      title="最近作品"
      description="你的画会留在作品墙，最多显示最近 6 幅。"
      icon={<History size={17} />}
      actions={
        <Link
          to="/gallery"
          className="font-sans text-[12px] text-indigo-200/80 transition hover:text-indigo-200"
        >
          去作品墙 →
        </Link>
      }
    >
      {works.length === 0 ? (
        <div className="flex min-h-[96px] items-center justify-center rounded-card border border-dashed border-indigo/25 bg-night/30 px-4 py-6 text-center">
          <span className="font-sans text-[13px] text-mist/40">还没有作品，去开一局，让阿龟替你留一幅。</span>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {works.slice(0, 6).map((w) => (
            <Link key={w.id} to="/gallery" className="group block">
              <div className="overflow-hidden rounded-card border border-indigo/20 bg-night/40 transition group-hover:-translate-y-0.5 group-hover:border-indigo/45">
                <TurtleCanvas
                  strokes={w.strokes}
                  animate={false}
                  label={`作品：${w.word}`}
                  className="!rounded-none !border-0 !shadow-none"
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="truncate font-serif text-[14px] text-mist/90">{w.word}</span>
                <span className="shrink-0 font-sans text-[11px] text-mist/40">
                  {formatDateShort(w.createdAt)}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

// ---------------- change password ----------------

function ChangePasswordCard({ onChanged }: { onChanged: () => void }) {
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<{ current?: string; next?: string; confirm?: string }>({});

  const submit = async () => {
    setError(null);
    const errs: typeof fieldErr = {};
    if (!current) errs.current = "请输入当前密码。";
    if (next.length < 10) errs.next = "新密码至少 10 个字符。";
    else if (next.length > 128) errs.next = "新密码最多 128 个字符。";
    if (confirm !== next) errs.confirm = "两次输入的新密码不一致。";
    setFieldErr(errs);
    if (Object.keys(errs).length > 0) return;

    setBusy(true);
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      toast("密码已更新，其他设备已退出登录。", "success");
      onChanged();
    } catch (e) {
      const fe = friendlyAuthError(e);
      setError(fe.message);
      if (fe.field === "password") setFieldErr({ current: fe.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title="修改密码"
      description="更新后，除当前设备外的登录都会被登出。"
      icon={<KeyRound size={17} />}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormAlert message={error} />
        <PasswordField
          id="pw-current"
          name="current-password"
          label="当前密码"
          autoComplete="current-password"
          value={current}
          onChange={setCurrent}
          disabled={busy}
          error={fieldErr.current}
        />
        <PasswordField
          id="pw-new"
          name="new-password"
          label="新密码"
          autoComplete="new-password"
          value={next}
          onChange={setNext}
          disabled={busy}
          error={fieldErr.next}
          placeholder="至少 10 个字符"
        />
        <PasswordField
          id="pw-confirm"
          name="confirm-password"
          label="确认新密码"
          autoComplete="new-password"
          value={confirm}
          onChange={setConfirm}
          disabled={busy}
          error={fieldErr.confirm}
        />
        <Button type="submit" variant="primary" disabled={busy} className="mt-1 self-start">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
          更新密码
        </Button>
      </form>
    </SectionCard>
  );
}

// ---------------- two-factor ----------------

function TwoFactorCard({ user, onChanged }: { user: User; onChanged: () => void }) {
  const { toast } = useToast();
  const refresh = useAuthStore((s) => s.refresh);
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<Setup2faResponse | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [uriOpen, setUriOpen] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [recoveryConfirmed, setRecoveryConfirmed] = useState(false);

  // disable modal
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [disableBusy, setDisableBusy] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);

  const doSetup = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.setup2fa();
      setSetup(res);
      setCode("");
      setUriOpen(false);
    } catch (e) {
      setError(friendlyAuthError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const doEnable = async () => {
    setError(null);
    if (code.trim().length !== 6) {
      setError("请输入验证器显示的 6 位验证码。");
      return;
    }
    setBusy(true);
    try {
      const res = await api.enable2fa(code.trim());
      setRecoveryCodes(res.recoveryCodes);
      setRecoveryConfirmed(false);
    } catch (e) {
      setError(friendlyAuthError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const finishRecovery = async () => {
    if (!recoveryConfirmed) return;
    setRecoveryCodes(null);
    setSetup(null);
    setCode("");
    setRecoveryConfirmed(false);
    toast("双重验证已开启。", "success");
    await refresh();
    onChanged();
  };

  const openDisable = () => {
    setDisableOpen(true);
    setDisablePassword("");
    setDisableCode("");
    setDisableError(null);
  };

  const doDisable = async () => {
    setDisableError(null);
    if (!disablePassword) {
      setDisableError("请输入当前密码。");
      return;
    }
    if (!disableCode.trim()) {
      setDisableError("请输入验证码或恢复码。");
      return;
    }
    setDisableBusy(true);
    try {
      await api.disable2fa(disablePassword, disableCode.trim());
      setDisableOpen(false);
      toast("双重验证已关闭。", "success");
      await refresh();
      onChanged();
    } catch (e) {
      setDisableError(friendlyAuthError(e).message);
    } finally {
      setDisableBusy(false);
    }
  };

  const copyAllRecovery = async () => {
    if (!recoveryCodes) return;
    const ok = await copyText(recoveryCodes.join("\n"));
    toast(ok ? "恢复码已复制。" : "复制失败，请手动选择。", ok ? "success" : "error");
  };

  const downloadRecovery = () => {
    if (!recoveryCodes) return;
    const text =
      "龟画 TurtleDraw — 双重验证恢复码\n" +
      "每张只能用一次，请离线妥善保存。\n\n" +
      recoveryCodes.join("\n") +
      "\n";
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "turtledraw-recovery-codes.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  return (
    <>
      <SectionCard
        title="双重验证（TOTP）"
        description="用验证器 App 生成的 6 位码，给登录多一道门闩。"
        icon={<ShieldCheck size={17} />}
        actions={
          user.twoFactorEnabled ? (
            <Pill tone="trust" icon={<Check size={12} />}>
              已开启
            </Pill>
          ) : (
            <Pill>未开启</Pill>
          )
        }
      >
        {user.twoFactorEnabled ? (
          <div className="flex flex-col gap-3">
            <p className="font-serif text-[13px] leading-[1.8] text-mist/65">
              当前已开启。登录时需要输入验证器里的验证码；如果丢失设备，可用恢复码进入。
            </p>
            <Button variant="danger" className="self-start" onClick={openDisable}>
              <ShieldOff size={15} /> 关闭双重验证
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <FormAlert message={error} />
            {!setup ? (
              <>
                <p className="font-serif text-[13px] leading-[1.8] text-mist/65">
                  尚未开启。生成密钥后，把它加到验证器 App（如 1Password、Google Authenticator），再输入 6 位码完成绑定。
                </p>
                <Button variant="primary" className="self-start" disabled={busy} onClick={() => void doSetup()}>
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
                  生成密钥
                </Button>
              </>
            ) : (
              <div className="flex flex-col gap-3">
                <div>
                  <div className="mb-1 font-sans text-[12px] text-mist/55">密钥（手动添加时输入）</div>
                  <div className="flex items-center gap-2 rounded-md border border-indigo/25 bg-night/60 px-3 py-2">
                    <code className="min-w-0 flex-1 break-all font-mono text-[13px] tracking-wider text-mist">
                      {setup.secret}
                    </code>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyText(setup.secret);
                        toast(ok ? "密钥已复制。" : "复制失败", ok ? "success" : "error");
                      }}
                      className="shrink-0 rounded p-1.5 text-mist/50 transition hover:text-mist"
                      aria-label="复制密钥"
                    >
                      <Copy size={15} />
                    </button>
                  </div>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setUriOpen((v) => !v)}
                    className="inline-flex items-center gap-1 font-sans text-[12px] text-indigo-200/80 transition hover:text-indigo-200"
                  >
                    {uriOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    otpauth 链接（可复制到验证器）
                  </button>
                  {uriOpen && (
                    <div className="mt-2 flex items-center gap-2 rounded-md border border-indigo/25 bg-night/60 px-3 py-2">
                      <code className="thin-scroll min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-mist/80">
                        {setup.otpauthUri}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await copyText(setup.otpauthUri);
                          toast(ok ? "链接已复制。" : "复制失败", ok ? "success" : "error");
                        }}
                        className="shrink-0 rounded p-1.5 text-mist/50 transition hover:text-mist"
                        aria-label="复制 otpauth 链接"
                      >
                        <Copy size={15} />
                      </button>
                    </div>
                  )}
                </div>

                <TotpField
                  id="enable-2fa-code"
                  name="one-time-code"
                  label="验证器中的 6 位验证码"
                  value={code}
                  onChange={setCode}
                  placeholder="123456"
                  disabled={busy}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="primary" disabled={busy} onClick={() => void doEnable()}>
                    {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                    启用双重验证
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void doSetup()}>
                    <RefreshCw size={14} /> 重新生成密钥
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </SectionCard>

      {/* Recovery codes modal — cannot close until confirmed saved. */}
      <Modal
        open={recoveryCodes !== null}
        onClose={() => {
          if (recoveryConfirmed) void finishRecovery();
        }}
        hideClose
        title="保存你的恢复码"
        maxWidth="max-w-lg"
      >
        <div className="flex flex-col gap-4">
          <p className="font-serif text-[13px] leading-[1.8] text-mist/75">
            这是你唯一的恢复码清单，<strong className="text-mist">只显示这一次</strong>。每张码只能使用一次，
            用于丢失手机或验证器时登录。请离线妥善保存。
          </p>
          <div className="grid grid-cols-2 gap-2 rounded-md border border-indigo/25 bg-night/60 p-3">
            {recoveryCodes?.map((rc) => (
              <code key={rc} className="font-mono text-[14px] tracking-[0.12em] text-mist">
                {rc}
              </code>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onClick={() => void copyAllRecovery()}>
              <Copy size={14} /> 复制全部
            </Button>
            <Button size="sm" variant="ghost" onClick={downloadRecovery}>
              <Download size={14} /> 下载 txt
            </Button>
          </div>
          <label className="flex items-start gap-2 font-sans text-[13px] text-mist/80">
            <input
              type="checkbox"
              checked={recoveryConfirmed}
              onChange={(e) => setRecoveryConfirmed(e.target.checked)}
              className="mt-1 h-4 w-4 accent-indigo-500"
            />
            我已妥善保存这些恢复码
          </label>
          <Button variant="primary" disabled={!recoveryConfirmed} onClick={() => void finishRecovery()}>
            完成
          </Button>
        </div>
      </Modal>

      {/* Disable modal */}
      <Modal
        open={disableOpen}
        onClose={() => setDisableOpen(false)}
        title="关闭双重验证"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDisableOpen(false)} disabled={disableBusy}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void doDisable()} disabled={disableBusy}>
              {disableBusy ? <Loader2 size={15} className="animate-spin" /> : <ShieldOff size={15} />}
              确认关闭
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="font-serif text-[13px] leading-[1.8] text-mist/70">
            关闭后，登录将只需密码。请输入当前密码，以及一个验证码或未使用的恢复码。
          </p>
          <FormAlert message={disableError} />
          <PasswordField
            id="disable-password"
            name="current-password"
            label="当前密码"
            autoComplete="current-password"
            value={disablePassword}
            onChange={setDisablePassword}
            disabled={disableBusy}
          />
          <TotpField
            id="disable-code"
            name="one-time-code"
            label="验证码或恢复码"
            value={disableCode}
            onChange={setDisableCode}
            placeholder="123456 或 ABCD-EFGH"
            disabled={disableBusy}
          />
        </div>
      </Modal>
    </>
  );
}

// ---------------- sessions ----------------

function SessionsCard({
  reloadKey,
  onCurrentRevoked,
  onChanged,
}: {
  reloadKey: number;
  onCurrentRevoked: () => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await api.getSessions();
      setSessions(res.sessions);
    } catch (e) {
      setErr(friendlyAuthError(e).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const revoke = async (s: SessionInfo) => {
    setBusyId(s.id);
    try {
      await api.revokeSession(s.id);
      if (s.current) {
        toast("已退出当前设备。", "success");
        onCurrentRevoked();
        return;
      }
      toast("该设备已退出登录。", "success");
      onChanged();
    } catch (e) {
      toast(friendlyAuthError(e).message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const revokeOthers = async () => {
    setRevokingOthers(true);
    try {
      const res = await api.revokeOtherSessions();
      toast(res.revoked > 0 ? `已退出 ${res.revoked} 台其他设备。` : "没有其他在线设备。", "success");
      onChanged();
    } catch (e) {
      toast(friendlyAuthError(e).message, "error");
    } finally {
      setRevokingOthers(false);
    }
  };

  const hasOthers = sessions.some((s) => !s.current);

  return (
    <SectionCard
      title="登录设备"
      description="发现不认识的设备，可以直接把它请出观测站。"
      icon={<Monitor size={17} />}
      actions={
        <Button
          size="sm"
          variant="ghost"
          disabled={revokingOthers || !hasOthers}
          onClick={() => void revokeOthers()}
        >
          {revokingOthers ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
          退出其他所有设备
        </Button>
      }
    >
      {loading ? (
        <div className="flex flex-col gap-2">
          <div className="skeleton h-16 w-full rounded-card" />
          <div className="skeleton h-16 w-full rounded-card" />
        </div>
      ) : err ? (
        <div className="flex flex-col items-start gap-2">
          <p className="font-sans text-[13px] text-pink-200">{err}</p>
          <Button size="sm" variant="ghost" onClick={() => void load()}>
            <RefreshCw size={14} /> 重试
          </Button>
        </div>
      ) : sessions.length === 0 ? (
        <p className="font-sans text-[13px] text-mist/45">暂时没有活跃的登录设备。</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {sessions.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-3 rounded-card border border-indigo/15 bg-night/40 p-3"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-night/60 text-mist/70">
                {/mobi|android|iphone|ipad/i.test(s.userAgent) ? <Smartphone size={16} /> : <Monitor size={16} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-sans text-[13px] font-medium text-mist">
                    {shortUa(s.userAgent)}
                  </span>
                  {s.current && (
                    <Pill tone="trust" className="!text-[11px]">
                      本设备
                    </Pill>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 font-sans text-[11px] text-mist/45">
                  <span>IP：{s.ip || "未知"}</span>
                  <span>创建于 {formatDateShort(s.createdAt)}</span>
                  <span>最近活动 {timeAgo(s.lastSeenAt)}</span>
                </div>
              </div>
              <Button
                size="sm"
                variant="danger"
                disabled={busyId === s.id}
                onClick={() => void revoke(s)}
              >
                {busyId === s.id ? <Loader2 size={13} className="animate-spin" /> : null}
                {s.current ? "退出此设备" : "撤销"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function shortUa(ua: string): string {
  if (!ua) return "未知设备";
  // Try a compact "Browser on OS" hint, fall back to a truncated string.
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Mac OS X|Macintosh/.test(ua)
      ? "macOS"
      : /Android/.test(ua)
        ? "Android"
        : /iPhone|iPad|iOS/.test(ua)
          ? "iOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  if (browser || os) return [browser, os].filter(Boolean).join(" · ");
  return ua.length > 48 ? `${ua.slice(0, 48)}…` : ua;
}

// ---------------- audit log ----------------

const AUDIT_LABELS: Record<string, string> = {
  register: "注册账号",
  login: "登录成功",
  login_failed: "登录失败",
  logout: "退出登录",
  password_change: "修改密码",
  password_reset_request: "申请重置密码",
  password_reset: "重置密码",
  two_factor_enabled: "开启双重验证",
  two_factor_disabled: "关闭双重验证",
  recovery_code_used: "使用恢复码",
  session_revoked: "撤销会话",
  sessions_revoked_others: "退出其他设备",
  account_deleted: "注销账号",
};

function auditIcon(event: string): ReactNode {
  switch (event) {
    case "register":
      return <UserPlus size={14} />;
    case "login":
      return <LogIn size={14} />;
    case "login_failed":
      return <AlertTriangle size={14} />;
    case "logout":
      return <LogOut size={14} />;
    case "password_change":
    case "password_reset":
      return <KeyRound size={14} />;
    case "password_reset_request":
      return <Mail size={14} />;
    case "two_factor_enabled":
      return <ShieldCheck size={14} />;
    case "two_factor_disabled":
      return <ShieldOff size={14} />;
    case "recovery_code_used":
      return <KeyRound size={14} />;
    case "session_revoked":
    case "sessions_revoked_others":
      return <XCircle size={14} />;
    case "account_deleted":
      return <Trash2 size={14} />;
    default:
      return <History size={14} />;
  }
}

function auditTone(event: string): string {
  if (event === "login_failed") return "text-pink-300";
  if (event === "login" || event === "two_factor_enabled") return "text-emerald-300";
  if (event === "account_deleted" || event === "two_factor_disabled") return "text-amber-300";
  return "text-indigo-300";
}

function AuditCard({ reloadKey }: { reloadKey: number }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await api.getAudit(20);
      setEvents(res.events);
    } catch (e) {
      setErr(friendlyAuthError(e).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  return (
    <SectionCard
      title="安全日志"
      description="最近 20 条账号安全相关记录。"
      icon={<History size={17} />}
      actions={
        <Button size="sm" variant="ghost" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={13} className={loading ? "animate-spin" : undefined} /> 刷新
        </Button>
      }
    >
      {loading ? (
        <div className="flex flex-col gap-2">
          <div className="skeleton h-10 w-full rounded-btn" />
          <div className="skeleton h-10 w-full rounded-btn" />
          <div className="skeleton h-10 w-full rounded-btn" />
        </div>
      ) : err ? (
        <div className="flex flex-col items-start gap-2">
          <p className="font-sans text-[13px] text-pink-200">{err}</p>
          <Button size="sm" variant="ghost" onClick={() => void load()}>
            <RefreshCw size={14} /> 重试
          </Button>
        </div>
      ) : events.length === 0 ? (
        <p className="font-sans text-[13px] text-mist/45">还没有安全记录。</p>
      ) : (
        <ul className="thin-scroll flex max-h-[320px] flex-col gap-1 overflow-y-auto pr-1">
          {events.map((ev, i) => (
            <li key={`${ev.event}-${ev.createdAt}-${i}`} className="flex items-start gap-3 rounded-btn px-2 py-2 hover:bg-white/5">
              <span className={cn("mt-0.5 shrink-0", auditTone(ev.event))}>{auditIcon(ev.event)}</span>
              <div className="min-w-0 flex-1">
                <div className="font-sans text-[13px] text-mist/90">
                  {AUDIT_LABELS[ev.event] ?? ev.event}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 font-sans text-[11px] text-mist/40">
                  <span title={new Date(ev.createdAt).toLocaleString()}>{timeAgo(ev.createdAt)}</span>
                  {ev.ip && <span>IP：{ev.ip}</span>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

// ---------------- danger zone ----------------

function DangerCard({ user, onDeleted }: { user: User; onDeleted: () => void }) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setPassword("");
    setCode("");
    setConfirmText("");
    setError(null);
  };

  const submit = async () => {
    setError(null);
    if (!password) {
      setError("请输入当前密码。");
      return;
    }
    if (user.twoFactorEnabled && !code.trim()) {
      setError("请输入验证码或恢复码。");
      return;
    }
    if (confirmText.trim() !== "删除") {
      setError("请输入「删除」两个字以确认。");
      return;
    }
    setBusy(true);
    try {
      await api.deleteAccount(password, user.twoFactorEnabled ? code.trim() : undefined);
      toast("账号已注销，作品将以匿名形式保留。", "success");
      close();
      onDeleted();
    } catch (e) {
      setError(friendlyAuthError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SectionCard
        title="危险区域"
        description="注销后无法恢复。你的作品与每日记录会以匿名形式保留。"
        icon={<AlertTriangle size={17} />}
        className="!border-heart/25"
      >
        <Button variant="danger" onClick={() => setOpen(true)}>
          <Trash2 size={15} /> 删除账号
        </Button>
      </SectionCard>

      <Modal
        open={open}
        onClose={close}
        title="删除账号"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={close} disabled={busy}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void submit()} disabled={busy}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
              永久删除
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="font-serif text-[13px] leading-[1.8] text-mist/70">
            此操作不可撤销。为确认是你本人，请输入当前密码
            {user.twoFactorEnabled ? "、一个验证码或恢复码" : ""}，并输入「删除」。
          </p>
          <FormAlert message={error} />
          <PasswordField
            id="delete-password"
            name="current-password"
            label="当前密码"
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
            disabled={busy}
          />
          {user.twoFactorEnabled && (
            <TotpField
              id="delete-code"
              name="one-time-code"
              label="验证码或恢复码"
              value={code}
              onChange={setCode}
              placeholder="123456 或 ABCD-EFGH"
              disabled={busy}
            />
          )}
          <TextField
            id="delete-confirm"
            name="confirm"
            label="输入「删除」以确认"
            value={confirmText}
            onChange={setConfirmText}
            placeholder="删除"
            disabled={busy}
            autoComplete="off"
          />
          <button
            type="button"
            onClick={() => navigate("/login", { state: { tab: "forgot" } })}
            className="self-start font-sans text-[11px] text-mist/40 underline transition hover:text-mist"
          >
            忘记密码？先重置密码
          </button>
        </div>
      </Modal>
    </>
  );
}

// ---------------- skeleton ----------------

function AccountSkeleton() {
  return (
    <SceneStage variant="studio" contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
        <SiteHeader />
        <main className="flex flex-1 flex-col gap-5 pb-12">
          <div className="skeleton h-10 w-48" />
          <div className="skeleton h-24 w-full rounded-card" />
          <div className="skeleton h-56 w-full rounded-card" />
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="skeleton h-64 w-full rounded-card" />
            <div className="skeleton h-64 w-full rounded-card" />
          </div>
        </main>
      </div>
    </SceneStage>
  );
}
