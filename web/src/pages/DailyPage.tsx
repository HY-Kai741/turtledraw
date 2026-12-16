import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Send,
  Share2,
  Sparkles,
  Target,
  Users,
  Undo2,
  Eye,
} from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { DialoguePanel } from "@/components/ui/DialoguePanel";
import { Button } from "@/components/ui/Button";
import { Pill, StatPill } from "@/components/ui/Pill";
import { InfoCard } from "@/components/ui/InfoCard";
import { TurtleEditor, type EditorError } from "@/components/ui/TurtleEditor";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { HowToPlayModal } from "@/components/HowToPlayModal";
import { useToast } from "@/components/ui/Toast";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { api, errorMessage } from "@/lib/api";
import {
  buildDailyShareText,
  copyText,
  formatDateCN,
  starString,
} from "@/lib/format";
import { clearDraft, getClientId, loadDraft, saveDraft } from "@/lib/storage";
import { interpretSource } from "@/lib/interp";
import { CARD_META, type CardKind } from "@/lib/turtle";
import type { DailyResponse, DailySubmitResult, Stroke } from "@/lib/types";
import { cn } from "@/lib/cn";

const PROGRAM_LABEL: Record<string, string> = {};
for (const kind of Object.keys(CARD_META) as CardKind[]) {
  PROGRAM_LABEL[CARD_META[kind].program] = CARD_META[kind].label;
}

type ViewMode = "both" | "mine" | "target";

export function DailyPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const clientId = useMemo(() => getClientId(), []);

  const [daily, setDaily] = useState<DailyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [source, setSource] = useState("");
  const [mine, setMine] = useState<Stroke[]>([]);
  const [view, setView] = useState<ViewMode>("both");
  const [runError, setRunError] = useState<EditorError | null>(null);
  const [result, setResult] = useState<DailySubmitResult | null>(null);
  const [submitError, setSubmitError] = useState<EditorError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [solutionOpen, setSolutionOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await api.getDaily(undefined, clientId);
      setDaily(res);
      setSource((prev) => prev || loadDraft(`daily:${res.date}`) || "");
    } catch (e) {
      setErr(errorMessage(e, "无法加载今天的题目"));
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Persist draft per day.
  useEffect(() => {
    if (daily?.date) saveDraft(`daily:${daily.date}`, source);
  }, [source, daily?.date]);

  const allowedMacros = useMemo(() => {
    if (!daily) return false;
    return daily.allowed.some((p) => ["circle", "rect", "polygon", "star"].includes(p));
  }, [daily]);

  const run = (src: string) => {
    const outcome = interpretSource(src);
    if (!outcome.ok) {
      setRunError({ message: outcome.message, line: outcome.line });
      return;
    }
    setRunError(null);
    setMine(outcome.strokes);
    if (outcome.warnings.length > 0) toast(outcome.warnings[0], "info");
    else if (outcome.strokes.length === 0) toast("程序运行完成，但没有画出任何线条。", "info");
  };

  const submit = async () => {
    if (!daily) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await api.submitDaily({ date: daily.date, clientId, commands: source });
      if (!res.ok) {
        setSubmitError({
          message: res.error?.message ?? "提交失败",
          line: res.error?.line,
        });
        toast(res.error?.message ?? "提交失败", "error");
        setResult(res);
      } else {
        setResult(res);
        if (res.pass) {
          toast(`通过！${starString(res.stars ?? 0)}`, "success");
        } else {
          toast("还差一点点，再调整一下形状。", "info");
        }
        // Refresh stats + (possibly) solution.
        try {
          const fresh = await api.getDaily(daily.date, clientId);
          setDaily(fresh);
        } catch {
          /* keep previous */
        }
      }
    } catch (e) {
      setSubmitError({ message: errorMessage(e, "提交失败") });
      toast(errorMessage(e, "提交失败"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const share = async () => {
    if (!daily || !result?.pass) return;
    const text = buildDailyShareText({
      date: daily.date,
      title: daily.title,
      stars: result.stars ?? 0,
      commandCount: result.commandCount ?? 0,
      par: result.par ?? daily.par,
    });
    const ok = await copyText(text);
    toast(ok ? "分享文案已复制" : "复制失败，请手动选择文本", ok ? "success" : "error");
  };

  const resetDraft = () => {
    if (!daily) return;
    clearDraft(`daily:${daily.date}`);
    setSource("");
    setMine([]);
    setRunError(null);
  };

  useDocumentTitle(daily?.title ? `每日一题 · ${daily.title}` : "每日一题");

  return (
    <SceneStage variant="dawn" contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
        <SiteHeader onHelp={() => setHelpOpen(true)} />

        {loading ? (
          <DailyLoading />
        ) : err ? (
          <div className="flex flex-1 items-center justify-center py-10">
            <div className="w-full max-w-[560px]">
              <DialoguePanel
                name="阿龟"
                actions={
                  <div className="flex gap-2">
                    <Button onClick={() => void load()}>重试</Button>
                    <Button variant="ghost" onClick={() => navigate("/")}>
                      <ArrowLeft size={15} /> 返回首页
                    </Button>
                  </div>
                }
              >
                今天的题目还没送到——{err}。要再敲一次门吗？
              </DialoguePanel>
            </div>
          </div>
        ) : daily ? (
          <main className="flex flex-1 flex-col gap-4 pb-8">
            <header className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-sans text-[12px] uppercase tracking-label text-mist/45">
                  {formatDateCN(daily.date)}
                </span>
                <Pill tone="indigo">第 {daily.index + 1} 题</Pill>
                <Pill icon={<Users size={12} />}>今日 {daily.today.attempts} 次尝试</Pill>
                <Pill icon={<CheckCircle2 size={12} />} tone="trust">
                  {daily.today.passes} 人通过
                </Pill>
              </div>
              <h1 className="font-serif text-[28px] font-medium leading-tight text-mist sm:text-[36px]">
                今日题目：{daily.title}
              </h1>
            </header>

            <div className="mt-3 w-full max-w-[760px]">
              <DialoguePanel name="阿龟" compact>
                {daily.hint}
              </DialoguePanel>
            </div>

            <div className="flex flex-wrap gap-2">
              <StatPill label="参考指令" value={`${daily.par} 条`} />
              <StatPill label="指令上限" value={`${daily.maxCommands} 条`} />
              <StatPill label="最少通过" value={daily.today.bestCommands ?? "—"} />
              {daily.today.yourBest != null && (
                <StatPill label="你的最佳" value={`${daily.today.yourBest} 条`} tone="indigo" />
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Left: canvas */}
              <div className="flex flex-col gap-3">
                <DailyCanvas target={daily.target.strokes} mine={mine} view={view} />
                <div className="flex items-center gap-1 self-start rounded-md border border-indigo/25 bg-night/50 p-1">
                  {(
                    [
                      { id: "both", label: "对照", icon: <Eye size={13} /> },
                      { id: "mine", label: "只看我的", icon: <Sparkles size={13} /> },
                      { id: "target", label: "只看目标", icon: <Target size={13} /> },
                    ] as { id: ViewMode; label: string; icon: ReactNode }[]
                  ).map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setView(v.id)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded px-2.5 py-1 text-[12px] transition",
                        view === v.id ? "bg-indigo/30 text-mist" : "text-mist/55 hover:text-mist",
                      )}
                    >
                      {v.icon}
                      {v.label}
                    </button>
                  ))}
                </div>
                <p className="text-[12px] text-mist/40">
                  目标图形以淡墨显示；运行后可在左侧本地预览，最终以下方提交结果为准。
                </p>
              </div>

              {/* Right: editor */}
              <div className="flex flex-col gap-3">
                {daily.allowed.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] text-mist/45">可用指令</span>
                    {daily.allowed.map((p) => (
                      <Pill key={p} className="!text-[11px]">
                        {PROGRAM_LABEL[p] ?? p}
                      </Pill>
                    ))}
                  </div>
                )}

                <div className="glass p-3">
                  <TurtleEditor
                    value={source}
                    onChange={(next) => {
                      setSource(next);
                      setSubmitError(null);
                    }}
                    onRun={run}
                    maxCommands={daily.maxCommands}
                    allowMacros={allowedMacros}
                    allowed={daily.allowed}
                    error={submitError ?? runError}
                    onClear={() => {
                      setMine([]);
                      setRunError(null);
                    }}
                    helperText="写完点「运行」在左侧预览；满意后提交，由服务器判定相似度。"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    onClick={submit}
                    disabled={submitting || source.trim().length === 0}
                  >
                    {submitting ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                    提交答案
                  </Button>
                  <Button variant="ghost" size="sm" onClick={resetDraft}>
                    <Undo2 size={14} /> 清空草稿
                  </Button>
                </div>

                {result && result.ok && (
                  <ResultCard
                    result={result}
                    par={daily.par}
                    solution={result.solution ?? daily.solution}
                    solutionOpen={solutionOpen}
                    onToggleSolution={() => setSolutionOpen((v) => !v)}
                    onShare={share}
                  />
                )}
              </div>
            </div>

            {daily.solution && !result && (
              <SolutionCard
                commands={daily.solution.commands}
                open={solutionOpen}
                onToggle={() => setSolutionOpen((v) => !v)}
              />
            )}
          </main>
        ) : null}
      </div>

      <HowToPlayModal open={helpOpen} onClose={() => setHelpOpen(false)} />
    </SceneStage>
  );
}

// ---------------- Canvas ----------------

function DailyCanvas({
  target,
  mine,
  view,
}: {
  target: Stroke[];
  mine: Stroke[];
  view: ViewMode;
}) {
  const showTarget = view !== "mine";
  const showMine = view !== "target";
  return (
    <div className="paper relative aspect-square w-full overflow-hidden rounded-card border border-indigo/25 shadow-card">
      <svg viewBox="0 0 1000 1000" className="h-full w-full" preserveAspectRatio="xMidYMid meet">
        {showTarget && (
          <g opacity={0.22}>
            {target.map((s, i) =>
              s.points.length >= 2 ? (
                <path
                  key={`t${i}`}
                  d={s.points.map((p, j) => `${j === 0 ? "M" : "L"}${p[0]} ${p[1]}`).join(" ")}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null,
            )}
          </g>
        )}
        {showMine &&
          mine.map((s, i) =>
            s.points.length >= 2 ? (
              <path
                key={`m${i}`}
                d={s.points.map((p, j) => `${j === 0 ? "M" : "L"}${p[0]} ${p[1]}`).join(" ")}
                fill="none"
                stroke={s.color}
                strokeWidth={s.width}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null,
          )}
      </svg>
      {showMine && mine.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="select-none font-serif text-[14px] text-night/25">运行后这里会显示你的画</span>
        </div>
      )}
    </div>
  );
}

// ---------------- Result ----------------

function ResultCard({
  result,
  par,
  solution,
  solutionOpen,
  onToggleSolution,
  onShare,
}: {
  result: DailySubmitResult;
  par: number;
  solution: { commands: string } | null;
  solutionOpen: boolean;
  onToggleSolution: () => void;
  onShare: () => void;
}) {
  const pass = !!result.pass;
  return (
    <InfoCard
      className={cn(!pass && "!border-heart/30")}
      title={
        <span className="flex items-center gap-2">
          {pass ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-trust/20 px-2 py-0.5 text-[12px] font-bold text-emerald-200">
              <CheckCircle2 size={13} /> 完成
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-heart/20 px-2 py-0.5 text-[12px] font-bold text-pink-200">
              未通过
            </span>
          )}
          {pass ? (
            <span className="text-amber-300">{starString(result.stars ?? 0)}</span>
          ) : (
            <span className="text-[13px] font-normal text-mist/60">再调整一下</span>
          )}
        </span>
      }
    >
      {pass ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1.5">
            <StatPill label="指令数" value={`${result.commandCount ?? 0} / ${par}`} tone="trust" />
            <StatPill label="相似度" value={`${result.similarity ?? 0}%`} />
          </div>
          <Button size="sm" variant="ghost" onClick={onShare} className="self-start">
            <Share2 size={14} /> 复制分享文案
          </Button>
          {solution && (
            <div>
              <button
                type="button"
                onClick={onToggleSolution}
                className="text-[12px] text-indigo-200/80 hover:text-indigo-200"
              >
                {solutionOpen ? "收起参考答案 ▲" : "查看参考答案 ▼"}
              </button>
              {solutionOpen && (
                <pre className="thin-scroll mt-2 max-h-56 overflow-auto rounded-md border border-indigo/20 bg-night/50 p-3 font-mono text-[12px] leading-relaxed text-mist/80">
                  {solution.commands}
                </pre>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1.5">
            <StatPill label="相似度" value={`${result.similarity ?? 0}%`} tone="heart" />
            <StatPill label="覆盖率" value={`${Math.round((result.coverage ?? 0) * 100)}%`} />
            <StatPill label="精确率" value={`${Math.round((result.precision ?? 0) * 100)}%`} />
            <StatPill label="指令数" value={result.commandCount ?? 0} />
          </div>
          <p className="font-serif text-[14px] leading-[1.8] text-mist/70">
            {suggest(result)}
          </p>
        </div>
      )}
    </InfoCard>
  );
}

function suggest(result: DailySubmitResult): string {
  const c = result.coverage ?? 0;
  const p = result.precision ?? 0;
  const parts: string[] = [];
  if (c < 0.9) parts.push("还有一些目标线条没画到，看看是不是漏了某条边或某个角。");
  if (p < 0.85) parts.push("有些线条偏离了目标轮廓，试着把多余的线收一收、让笔迹更贴合。");
  if (parts.length === 0) parts.push("形状已经很接近了，试试精简指令数或微调端点位置。");
  return parts.join(" ");
}

function SolutionCard({
  commands,
  open,
  onToggle,
}: {
  commands: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <InfoCard
      title="你已通过，参考答案"
      className="max-w-[720px]"
    >
      <button type="button" onClick={onToggle} className="text-[12px] text-indigo-200/80 hover:text-indigo-200">
        {open ? "收起 ▲" : "展开 ▼"}
      </button>
      {open && (
        <pre className="thin-scroll mt-2 max-h-64 overflow-auto rounded-md border border-indigo/20 bg-night/50 p-3 font-mono text-[12px] leading-relaxed text-mist/80">
          {commands}
        </pre>
      )}
    </InfoCard>
  );
}

function DailyLoading() {
  return (
    <main className="flex flex-1 flex-col gap-4 py-4">
      <div className="skeleton h-6 w-48" />
      <div className="skeleton h-12 w-72" />
      <div className="skeleton h-24 w-full max-w-[760px] rounded-card" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="skeleton aspect-square w-full rounded-card" />
        <div className="skeleton h-[420px] w-full rounded-card" />
      </div>
    </main>
  );
}
