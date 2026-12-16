import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { DialoguePanel } from "@/components/ui/DialoguePanel";
import { Button } from "@/components/ui/Button";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { useToast } from "@/components/ui/Toast";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PasswordField } from "@/components/auth/Fields";
import { api } from "@/lib/api";
import { friendlyAuthError, type FriendlyError } from "@/lib/authErrors";

const MIN_LEN = 10;

export function ResetPasswordPage() {
  useDocumentTitle("重置密码");
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const token = (searchParams.get("token") ?? "").trim();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirm?: string }>({});

  const submit = async () => {
    setError(null);
    const errs: { password?: string; confirm?: string } = {};
    if (!token) {
      setError({ message: "重置链接缺少令牌，请重新申请。" });
      return;
    }
    if (password.length < MIN_LEN) errs.password = `密码至少 ${MIN_LEN} 个字符。`;
    else if (password.length > 128) errs.password = "密码最多 128 个字符。";
    if (confirm !== password) errs.confirm = "两次输入的密码不一致。";
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setBusy(true);
    try {
      await api.resetPassword(token, password);
      setDone(true);
      toast("密码已重置，请用新密码登录。", "success");
    } catch (e) {
      const fe = friendlyAuthError(e);
      setError(fe);
      if (fe.field === "password") setFieldErrors({ password: fe.message });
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
                重置密码
              </h1>
              <p className="mt-2 font-serif text-[14px] leading-[1.8] text-mist/60">
                设置一句新的暗号。完成后，其他设备上的登录会一并失效。
              </p>
            </div>

            <DialoguePanel name="阿龟" compact className="mb-6">
              {done
                ? "暗号换好了。下次进门，用新的那一句就好。"
                : !token
                  ? "这枚钥匙好像缺了一角——链接里没有令牌。回登录页重新申请一封邮件吧。"
                  : "把新的暗号写两遍给我，要足够长、足够难猜。"}
            </DialoguePanel>

            <div className="rounded-card border border-indigo/25 bg-[rgba(26,32,44,0.82)] p-6 shadow-dialogue backdrop-blur-xl">
              {done ? (
                <div className="flex flex-col gap-4">
                  <p
                    role="status"
                    className="flex items-center gap-2 rounded-md border border-trust/35 bg-trust/10 px-3 py-3 font-sans text-[13px] text-emerald-100"
                  >
                    <CheckCircle2 size={16} /> 密码已更新，现在可以用新密码登录了。
                  </p>
                  <Button variant="primary" className="w-full !py-2.5" onClick={() => navigate("/login")}>
                    去登录
                  </Button>
                </div>
              ) : !token ? (
                <div className="flex flex-col gap-4">
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-heart/35 bg-heart/10 px-3 py-3 font-sans text-[13px] leading-snug text-pink-200"
                  >
                    <AlertCircle size={15} className="mt-0.5 shrink-0" />
                    重置链接缺少令牌，无法继续。请重新申请重置邮件。
                  </p>
                  <Button
                    variant="primary"
                    className="w-full !py-2.5"
                    onClick={() => navigate("/login", { state: { tab: "forgot" } })}
                  >
                    重新申请重置
                  </Button>
                  <Link
                    to="/login"
                    className="text-center font-sans text-[12px] text-mist/50 transition hover:text-mist"
                  >
                    返回登录
                  </Link>
                </div>
              ) : (
                <form
                  className="flex flex-col gap-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                  }}
                >
                  {error && (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-md border border-heart/35 bg-heart/10 px-3 py-2 font-sans text-[13px] leading-snug text-pink-200"
                    >
                      <AlertCircle size={15} className="mt-0.5 shrink-0" />
                      <span>
                        {error.message}
                        {error.message.includes("过期") && (
                          <>
                            {" "}
                            <Link
                              to="/login"
                              state={{ tab: "forgot" }}
                              className="underline hover:text-pink-100"
                            >
                              重新申请
                            </Link>
                          </>
                        )}
                      </span>
                    </p>
                  )}
                  <PasswordField
                    id="reset-password"
                    name="new-password"
                    label="新密码"
                    autoComplete="new-password"
                    value={password}
                    onChange={setPassword}
                    placeholder={`至少 ${MIN_LEN} 个字符`}
                    autoFocus
                    disabled={busy}
                    error={fieldErrors.password}
                  />
                  <PasswordField
                    id="reset-confirm"
                    name="confirm-password"
                    label="确认新密码"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={setConfirm}
                    placeholder="再输入一次新密码"
                    disabled={busy}
                    error={fieldErrors.confirm}
                    onKeyDown={(e) => e.key === "Enter" && void submit()}
                  />
                  <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5">
                    {busy ? <Loader2 size={16} className="animate-spin" /> : null}
                    {busy ? "提交中…" : "重置密码"}
                  </Button>
                  <Link
                    to="/login"
                    className="text-center font-sans text-[12px] text-mist/50 transition hover:text-mist"
                  >
                    返回登录
                  </Link>
                </form>
              )}
            </div>
          </div>
        </main>
      </div>
    </SceneStage>
  );
}
