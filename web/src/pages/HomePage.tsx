import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { LogIn, Users, CalendarDays, Images, ArrowRight, Loader2 } from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { DialoguePanel } from "@/components/ui/DialoguePanel";
import { ChoiceButton } from "@/components/ui/ChoiceButton";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { HowToPlayModal } from "@/components/HowToPlayModal";
import { useToast } from "@/components/ui/Toast";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { api, errorMessage } from "@/lib/api";
import { saveIdentity } from "@/lib/storage";
import { useRoomStore } from "@/store/room";
import { useAuthStore } from "@/store/auth";

type FormMode = "none" | "create" | "join";

export function HomePage() {
  useDocumentTitle();
  const navigate = useNavigate();
  const { toast } = useToast();
  const setIdentity = useRoomStore((s) => s.setIdentity);
  const authUser = useAuthStore((s) => s.user);

  const [searchParams] = useSearchParams();
  const roomParam = searchParams.get("room");

  const [helpOpen, setHelpOpen] = useState(false);
  const [mode, setMode] = useState<FormMode>(roomParam ? "join" : "none");
  const [nickname, setNickname] = useState("");
  const [code, setCode] = useState((roomParam ?? "").toUpperCase().slice(0, 5));
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const validNickname = nickname.trim().length >= 1 && nickname.trim().length <= 16;

  // Signed-in players get their username pre-filled once, still editable.
  const prefilledNickname = useRef(false);
  useEffect(() => {
    if (prefilledNickname.current || !authUser) return;
    if (nickname.trim() === "") {
      setNickname(authUser.username.slice(0, 16));
    }
    prefilledNickname.current = true;
  }, [authUser, nickname]);

  const enterRoom = (result: {
    code: string;
    playerId: string;
    token: string;
    state: unknown;
  }) => {
    const identity = {
      code: result.code,
      playerId: result.playerId,
      token: result.token,
      nickname: nickname.trim(),
    };
    saveIdentity(identity);
    setIdentity(identity);
    navigate(`/lobby/${result.code}`);
  };

  const handleCreate = async () => {
    if (!validNickname) {
      setFormError("昵称需要 1–16 个字符。");
      return;
    }
    setBusy("create");
    setFormError(null);
    try {
      const res = await api.createRoom(nickname.trim());
      toast("房间开好了，等你入座。", "success");
      enterRoom(res);
    } catch (err) {
      setFormError(errorMessage(err));
      setBusy(null);
    }
  };

  const handleJoin = async () => {
    const trimmedCode = code.trim().toUpperCase();
    if (!validNickname) {
      setFormError("昵称需要 1–16 个字符。");
      return;
    }
    if (!/^[A-Z0-9]{5}$/.test(trimmedCode)) {
      setFormError("房间码是 5 位字母数字。");
      return;
    }
    setBusy("join");
    setFormError(null);
    try {
      const res = await api.joinRoom(trimmedCode, nickname.trim());
      enterRoom(res);
    } catch (err) {
      setFormError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <SceneStage variant="harbor" contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
        <SiteHeader onHelp={() => setHelpOpen(true)} />

        <main className="flex flex-1 flex-col items-center justify-center py-6 text-center sm:py-10">
          <h1 className="animate-fade-up font-serif text-[34px] font-medium leading-[1.3] text-mist sm:text-[44px]">
            让乌龟替你画。
          </h1>
          <p className="mt-4 max-w-xl animate-fade-up font-serif text-[16px] leading-[1.8] text-mist/65 sm:text-[18px]">
            写下几行指令，阿龟会在夜海的画纸上把它们画出来。
            <br className="hidden sm:block" />
            然后，让你的朋友来猜——你画的究竟是什么。
          </p>
        </main>

        <div className="mx-auto w-full max-w-[960px] pb-6 sm:pb-8">
          <DialoguePanel
            name="阿龟"
            actions={
              <>
                <ChoiceButton
                  variant="primary"
                  icon={<Users size={18} />}
                  description="2–8 人，开一局新的猜词夜"
                  disabled={busy !== null}
                  onClick={() => {
                    setMode(mode === "create" ? "none" : "create");
                    setFormError(null);
                  }}
                >
                  创建房间
                </ChoiceButton>

                {mode === "create" && (
                  <InlineForm
                    submitLabel="开一局"
                    busy={busy === "create"}
                    error={formError}
                    onSubmit={handleCreate}
                  >
                    <label className="block">
                      <span className="mb-1.5 block text-[12px] text-mist/55">你的昵称</span>
                      <input
                        autoFocus
                        className="field"
                        placeholder="比如：小龟"
                        maxLength={16}
                        value={nickname}
                        onChange={(e) => setNickname(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                      />
                    </label>
                  </InlineForm>
                )}

                <ChoiceButton
                  icon={<LogIn size={18} />}
                  description="输入 5 位房间码，入座朋友的画室"
                  disabled={busy !== null}
                  onClick={() => {
                    setMode(mode === "join" ? "none" : "join");
                    setFormError(null);
                  }}
                >
                  加入房间
                </ChoiceButton>

                {mode === "join" && (
                  <InlineForm
                    submitLabel="入座"
                    busy={busy === "join"}
                    error={formError}
                    onSubmit={handleJoin}
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px]">
                      <label className="block">
                        <span className="mb-1.5 block text-[12px] text-mist/55">你的昵称</span>
                        <input
                          autoFocus
                          className="field"
                          placeholder="比如：小龟"
                          maxLength={16}
                          value={nickname}
                          onChange={(e) => setNickname(e.target.value)}
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1.5 block text-[12px] text-mist/55">房间码</span>
                        <input
                          className="field field-code"
                          placeholder="K7M2Q"
                          maxLength={5}
                          value={code}
                          onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 5))}
                          onKeyDown={(e) => e.key === "Enter" && handleJoin()}
                        />
                      </label>
                    </div>
                  </InlineForm>
                )}

                <ChoiceButton
                  icon={<CalendarDays size={18} />}
                  description="今天的绘画题，独立挑战"
                  disabled={busy !== null}
                  onClick={() => navigate("/daily")}
                >
                  每日一题
                </ChoiceButton>

                <ChoiceButton
                  icon={<Images size={18} />}
                  description="看看大家用代码画出的东西"
                  disabled={busy !== null}
                  onClick={() => navigate("/gallery")}
                >
                  作品墙
                </ChoiceButton>
              </>
            }
          >
            夜里的海很安静，只有灯塔在慢慢转。我是阿龟，观测站的绘图员。
            你把想法写成几行指令，我就替你把它们一笔一笔画在纸上。准备好了吗？
          </DialoguePanel>
        </div>
      </div>

      <HowToPlayModal open={helpOpen} onClose={() => setHelpOpen(false)} />
    </SceneStage>
  );
}

function InlineForm({
  children,
  submitLabel,
  busy,
  error,
  onSubmit,
}: {
  children: ReactNode;
  submitLabel: string;
  busy: boolean;
  error: string | null;
  onSubmit: () => void;
}) {
  return (
    <div className="rounded-card border border-indigo/20 bg-night/50 p-4 animate-fade-up">
      <div className="flex flex-col gap-3">{children}</div>
      {error && (
        <p className="mt-3 text-[13px] text-pink-300" role="alert">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        <button type="button" onClick={onSubmit} disabled={busy} className="btn btn-primary">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />}
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
