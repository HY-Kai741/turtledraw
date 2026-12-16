import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowLeft, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { DialoguePanel } from "@/components/ui/DialoguePanel";
import { Button } from "@/components/ui/Button";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { useToast } from "@/components/ui/Toast";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PasswordField, TextField, TotpField } from "@/components/auth/Fields";
import { api, ApiError } from "@/lib/api";
import { friendlyAuthError, type AuthField, type FriendlyError } from "@/lib/authErrors";
import { useAuthStore } from "@/store/auth";
import type { AuthConfig } from "@/lib/types";

const DEFAULT_CONFIG: AuthConfig = {
  registrationEnabled: true,
  smtpEnabled: false,
  passwordMinLength: 10,
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[\p{L}\p{N}_-]{3,20}$/u;

type Tab = "login" | "register" | "forgot";
type LoginStep = "password" | "2fa";

export function LoginPage() {
  useDocumentTitle("登录");
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const user = useAuthStore((s) => s.user);
  const status = useAuthStore((s) => s.status);
  const refresh = useAuthStore((s) => s.refresh);
  const setAuth = useAuthStore((s) => s.setAuth);

  const state = location.state as { from?: string; tab?: string } | null;
  const from =
    state?.from && !state.from.startsWith("/login") && !state.from.startsWith("/reset-password")
      ? state.from
      : "/";

  const [config, setConfig] = useState<AuthConfig>(DEFAULT_CONFIG);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>(state?.tab === "forgot" ? "forgot" : "login");
  const [step, setStep] = useState<LoginStep>("password");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<FriendlyError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<AuthField, string>>>({});
  const manualNav = useRef(false);

  // login
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [code, setCode] = useState("");

  // register
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  // forgot
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotSent, setForgotSent] = useState(false);

  const minLen = config.passwordMinLength || 10;

  useEffect(() => {
    let alive = true;
    api
      .getAuthConfig()
      .then((c) => alive && setConfig({ ...DEFAULT_CONFIG, ...c }))
      .catch(() => alive && setConfig(DEFAULT_CONFIG))
      .finally(() => alive && setConfigLoaded(true));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (configLoaded && !config.registrationEnabled && tab === "register") setTab("login");
  }, [configLoaded, config.registrationEnabled, tab]);

  useEffect(() => {
    if (manualNav.current) return;
    if (status === "ready" && user) navigate("/account", { replace: true });
  }, [status, user, navigate]);

  const resetMessages = () => {
    setFormError(null);
    setFieldErrors({});
  };

  const switchTab = (t: Tab) => {
    setTab(t);
    resetMessages();
    setStep("password");
    setCode("");
  };

  const finishLogin = async (u: Parameters<typeof setAuth>[0], message: string) => {
    manualNav.current = true;
    setAuth(u);
    await refresh();
    toast(message, "success");
    navigate(from, { replace: true });
  };

  const doLogin = async () => {
    resetMessages();
    if (!identifier.trim() || !password) {
      setFormError({ message: "请填写用户名/邮箱和密码。" });
      return;
    }
    setBusy(true);
    try {
      const res = await api.login({ identifier: identifier.trim(), password });
      if (res.twoFactorRequired) {
        setChallengeToken(res.challengeToken);
        setCode("");
        setStep("2fa");
      } else {
        await finishLogin(res.user, "欢迎回来。");
      }
    } catch (e) {
      setFormError(friendlyAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  const doLogin2fa = async () => {
    resetMessages();
    if (!code.trim()) {
      setFormError({ message: "请输入 6 位验证码或恢复码。", field: "code" });
      return;
    }
    setBusy(true);
    try {
      const res = await api.login2fa({ challengeToken, code: code.trim() });
      await finishLogin(res.user, "验证通过，欢迎回来。");
    } catch (e) {
      const fe = friendlyAuthError(e);
      setFormError(fe);
      if (fe.field) setFieldErrors({ [fe.field]: fe.message });
      if (e instanceof ApiError && e.code === "CHALLENGE_EXPIRED") {
        // Keep the code field but guide the user back.
        setFormError({ message: "验证已过期，请返回重新输入密码。" });
      }
    } finally {
      setBusy(false);
    }
  };

  const doRegister = async () => {
    const errs: Partial<Record<AuthField, string>> = {};
    if (!USERNAME_RE.test(username.trim())) {
      errs.username = "用户名需为 3–20 个字符，仅限字母、数字、下划线或连字符。";
    }
    if (!EMAIL_RE.test(email.trim()) || email.trim().length > 254) {
      errs.email = "请输入有效的邮箱地址。";
    }
    if (regPassword.length < minLen) {
      errs.password = `密码至少 ${minLen} 个字符。`;
    } else if (regPassword.length > 128) {
      errs.password = "密码最多 128 个字符。";
    }
    if (confirm !== regPassword) {
      errs.confirm = "两次输入的密码不一致。";
    }
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      setFormError({ message: "请检查标红的字段。", field: Object.keys(errs)[0] as AuthField });
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const res = await api.register({
        username: username.trim(),
        email: email.trim(),
        password: regPassword,
      });
      await finishLogin(res.user, "账号创建成功，欢迎加入。");
    } catch (e) {
      const fe = friendlyAuthError(e);
      setFormError(fe);
      if (fe.field) setFieldErrors({ [fe.field]: fe.message });
    } finally {
      setBusy(false);
    }
  };

  const doForgot = async () => {
    resetMessages();
    if (!EMAIL_RE.test(forgotEmail.trim())) {
      setFormError({ message: "请输入有效的邮箱地址。", field: "email" });
      setFieldErrors({ email: "请输入有效的邮箱地址。" });
      return;
    }
    setBusy(true);
    try {
      await api.forgotPassword(forgotEmail.trim());
      setForgotSent(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === "RATE_LIMITED") {
        // Spec returns 202 regardless; show the same success copy.
        setForgotSent(true);
      } else {
        const fe = friendlyAuthError(e);
        setFormError(fe);
        if (fe.field) setFieldErrors({ [fe.field]: fe.message });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SceneStage variant="harbor" contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
        <SiteHeader />
        <main className="flex flex-1 items-start justify-center pb-10 pt-2 sm:items-center sm:pb-14">
          <div className="w-full max-w-[480px] animate-fade-up">
            <div className="mb-5 text-center">
              <h1 className="font-serif text-[30px] font-medium leading-tight text-mist sm:text-[34px]">
                欢迎回到观测站
              </h1>
              <p className="mt-2 font-serif text-[14px] leading-[1.8] text-mist/60">
                登录后，你的战绩、每日记录与作品会一直留在档案馆里。
              </p>
            </div>

            <DialoguePanel name="阿龟" compact className="mb-6">
              {step === "2fa"
                ? "这一步多一道门闩。打开你的验证器，把当下的 6 位验证码念给我，也可以用一张恢复码。"
                : tab === "register"
                  ? "新来的画师？给我一个名字、一个邮箱和一句只有你知道的暗号，就能在这留下痕迹了。"
                  : tab === "forgot"
                    ? "把注册时的邮箱告诉我。若它还在这里，我会让信鸽衔一枚重置的钥匙过去。"
                    : "又见面了。报上你的名字和暗号——观测站认得每一位老朋友。"}
            </DialoguePanel>

            <div className="relative rounded-card border border-indigo/25 bg-[rgba(26,32,44,0.82)] p-6 shadow-dialogue backdrop-blur-xl">
              {step === "2fa" ? (
                <TwoFactorStep
                  code={code}
                  setCode={setCode}
                  busy={busy}
                  error={fieldErrors.code}
                  onSubmit={doLogin2fa}
                  onBack={() => {
                    setStep("password");
                    setCode("");
                    resetMessages();
                  }}
                />
              ) : tab === "forgot" ? (
                <ForgotPanel
                  email={forgotEmail}
                  setEmail={setForgotEmail}
                  busy={busy}
                  sent={forgotSent}
                  smtpEnabled={config.smtpEnabled}
                  error={fieldErrors.email}
                  onSubmit={doForgot}
                  onBack={() => switchTab("login")}
                />
              ) : (
                <>
                  <div
                    role="tablist"
                    aria-label="登录或注册"
                    className={`mb-5 grid gap-1 rounded-btn border border-indigo/20 bg-night/40 p-1 ${
                      config.registrationEnabled ? "grid-cols-2" : "grid-cols-1"
                    }`}
                  >
                    <TabButton active={tab === "login"} onClick={() => switchTab("login")}>
                      登录
                    </TabButton>
                    {config.registrationEnabled && (
                      <TabButton active={tab === "register"} onClick={() => switchTab("register")}>
                        注册
                      </TabButton>
                    )}
                  </div>

                  {configLoaded && !config.registrationEnabled && (
                    <p className="mb-4 rounded-md border border-indigo/20 bg-night/40 px-3 py-2 font-sans text-[12px] text-mist/55">
                      本站暂未开放注册，如需账号请联系管理员。
                    </p>
                  )}

                  <FormError error={formError} />

                  {tab === "login" ? (
                    <form
                      className="flex flex-col gap-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void doLogin();
                      }}
                    >
                      <TextField
                        id="login-identifier"
                        name="identifier"
                        label="用户名或邮箱"
                        autoComplete="username"
                        value={identifier}
                        onChange={setIdentifier}
                        placeholder="例如：小龟 或 turtle@example.com"
                        autoFocus
                        disabled={busy}
                      />
                      <PasswordField
                        id="login-password"
                        name="password"
                        label="密码"
                        autoComplete="current-password"
                        value={password}
                        onChange={setPassword}
                        placeholder="输入你的密码"
                        disabled={busy}
                        onKeyDown={(e) => e.key === "Enter" && void doLogin()}
                      />
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => switchTab("forgot")}
                          className="font-sans text-[12px] text-indigo-200/80 transition hover:text-indigo-200"
                        >
                          忘记密码？
                        </button>
                        <Link
                          to="/"
                          className="font-sans text-[12px] text-mist/45 transition hover:text-mist"
                        >
                          先随便逛逛
                        </Link>
                      </div>
                      <Button type="submit" variant="primary" disabled={busy} className="mt-1 w-full !py-2.5">
                        {busy ? <Loader2 size={16} className="animate-spin" /> : null}
                        {busy ? "登录中…" : "登录"}
                      </Button>
                    </form>
                  ) : (
                    <form
                      className="flex flex-col gap-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void doRegister();
                      }}
                    >
                      <TextField
                        id="reg-username"
                        name="username"
                        label="用户名"
                        autoComplete="username"
                        value={username}
                        onChange={setUsername}
                        placeholder="3–20 个字符，可用中文"
                        autoFocus
                        disabled={busy}
                        maxLength={20}
                        error={fieldErrors.username}
                        helper="字母、数字、下划线或连字符，展示时会保留大小写。"
                      />
                      <TextField
                        id="reg-email"
                        name="email"
                        label="邮箱"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={email}
                        onChange={setEmail}
                        placeholder="turtle@example.com"
                        disabled={busy}
                        error={fieldErrors.email}
                      />
                      <PasswordField
                        id="reg-password"
                        name="new-password"
                        label="密码"
                        autoComplete="new-password"
                        value={regPassword}
                        onChange={setRegPassword}
                        placeholder={`至少 ${minLen} 个字符`}
                        disabled={busy}
                        error={fieldErrors.password}
                      />
                      <PasswordField
                        id="reg-confirm"
                        name="confirm-password"
                        label="确认密码"
                        autoComplete="new-password"
                        value={confirm}
                        onChange={setConfirm}
                        placeholder="再输入一次密码"
                        disabled={busy}
                        error={fieldErrors.confirm}
                        onKeyDown={(e) => e.key === "Enter" && void doRegister()}
                      />
                      <Button type="submit" variant="primary" disabled={busy} className="mt-1 w-full !py-2.5">
                        {busy ? <Loader2 size={16} className="animate-spin" /> : null}
                        {busy ? "创建中…" : "创建账号"}
                      </Button>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    </SceneStage>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-md px-3 py-2 font-sans text-[14px] font-medium transition ${
        active ? "bg-indigo/25 text-mist shadow-sm" : "text-mist/55 hover:text-mist"
      }`}
    >
      {children}
    </button>
  );
}

function FormError({ error }: { error: FriendlyError | null }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="mb-4 flex items-start gap-2 rounded-md border border-heart/35 bg-heart/10 px-3 py-2 font-sans text-[13px] leading-snug text-pink-200"
    >
      <AlertCircle size={15} className="mt-0.5 shrink-0" />
      <span>{error.message}</span>
    </p>
  );
}

function TwoFactorStep({
  code,
  setCode,
  busy,
  error,
  onSubmit,
  onBack,
}: {
  code: string;
  setCode: (v: string) => void;
  busy: boolean;
  error?: string;
  onSubmit: () => void;
  onBack: () => void;
}) {
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex items-center gap-2 font-sans text-[13px] text-mist/65">
        <ShieldCheck size={16} className="text-indigo-200" />
        两步验证
      </div>
      <p className="font-serif text-[13px] leading-[1.8] text-mist/60">
        打开验证器 App 查看当前 6 位验证码，或输入一个未使用的恢复码（形如 ABCD-EFGH）。
      </p>
      <TotpField
        id="login-2fa"
        name="one-time-code"
        label="验证码或恢复码"
        value={code}
        onChange={setCode}
        placeholder="123456 或 ABCD-EFGH"
        autoFocus
        disabled={busy}
        error={error}
      />
      <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5">
        {busy ? <Loader2 size={16} className="animate-spin" /> : null}
        {busy ? "验证中…" : "验证并登录"}
      </Button>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center justify-center gap-1.5 font-sans text-[12px] text-mist/50 transition hover:text-mist"
      >
        <RotateCcw size={13} /> 返回重新输入密码
      </button>
    </form>
  );
}

function ForgotPanel({
  email,
  setEmail,
  busy,
  sent,
  smtpEnabled,
  error,
  onSubmit,
  onBack,
}: {
  email: string;
  setEmail: (v: string) => void;
  busy: boolean;
  sent: boolean;
  smtpEnabled: boolean;
  error?: string;
  onSubmit: () => void;
  onBack: () => void;
}) {
  if (sent) {
    return (
      <div className="flex flex-col gap-4">
        <p
          role="status"
          className="rounded-md border border-trust/35 bg-trust/10 px-3 py-3 font-sans text-[13px] leading-relaxed text-emerald-100"
        >
          如果该邮箱已注册，我们已发送重置链接。请查收邮件并在 30 分钟内完成重置。
        </p>
        {!smtpEnabled && (
          <p className="rounded-md border border-indigo/25 bg-night/40 px-3 py-2 font-sans text-[12px] leading-relaxed text-mist/60">
            本站尚未配置邮件服务，可能收不到邮件，请联系管理员重置密码。
          </p>
        )}
        <Button variant="primary" className="w-full !py-2.5" onClick={onBack}>
          返回登录
        </Button>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <TextField
        id="forgot-email"
        name="email"
        label="注册邮箱"
        type="email"
        inputMode="email"
        autoComplete="email"
        value={email}
        onChange={setEmail}
        placeholder="turtle@example.com"
        autoFocus
        disabled={busy}
        error={error}
        onKeyDown={(e) => e.key === "Enter" && onSubmit()}
      />
      <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5">
        {busy ? <Loader2 size={16} className="animate-spin" /> : null}
        {busy ? "发送中…" : "发送重置链接"}
      </Button>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center justify-center gap-1.5 font-sans text-[12px] text-mist/50 transition hover:text-mist"
      >
        <ArrowLeft size={13} /> 返回登录
      </button>
    </form>
  );
}
