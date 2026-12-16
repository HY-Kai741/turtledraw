import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  PenLine,
  Share2,
  Sparkles,
} from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { TurtleCanvas } from "@/components/ui/TurtleCanvas";
import { SlotCard } from "@/components/ui/InfoCard";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { useToast } from "@/components/ui/Toast";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { api, errorMessage } from "@/lib/api";
import {
  copyText,
  downloadPng,
  downloadSvg,
  formatDateShort,
  slugFilename,
} from "@/lib/format";
import type { GalleryItem } from "@/lib/types";

const PAGE_SIZE = 12;

/** Public signature for a work. Deleted accounts have drawerName cleared to ""
 * for anonymisation, so fall back to 匿名 rather than showing a blank. */
function authorName(name: string): string {
  return (name ?? "").trim() || "匿名";
}

export function GalleryPage() {
  useDocumentTitle("作品墙");
  const navigate = useNavigate();
  const { toast } = useToast();

  const [items, setItems] = useState<GalleryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<GalleryItem | null>(null);
  const offsetRef = useRef(0);

  const loadFirst = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await api.getGallery(PAGE_SIZE, 0);
      setItems(res.items);
      setTotal(res.total);
      offsetRef.current = res.items.length;
    } catch (e) {
      setErr(errorMessage(e, "作品墙加载失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFirst();
  }, [loadFirst]);

  const loadMore = async () => {
    if (loadingMore || items.length >= total) return;
    setLoadingMore(true);
    try {
      const res = await api.getGallery(PAGE_SIZE, offsetRef.current);
      setItems((prev) => [...prev, ...res.items]);
      setTotal(res.total);
      offsetRef.current += res.items.length;
    } catch (e) {
      toast(errorMessage(e, "加载更多失败"), "error");
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <SceneStage variant="studio" contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
        <SiteHeader />

        <main className="flex flex-1 flex-col gap-5 pb-10">
          <header className="flex flex-col gap-1">
            <h1 className="font-serif text-[30px] font-medium text-mist sm:text-[38px]">作品墙</h1>
            <p className="font-serif text-[15px] leading-[1.8] text-mist/55">
              每一幅都是某位画师用几行代码，在夜里一笔一笔画出来的。
            </p>
          </header>

          {loading ? (
            <GallerySkeleton />
          ) : err ? (
            <div className="flex flex-col items-center gap-3 rounded-card border border-heart/25 bg-heart/5 py-12">
              <p className="font-serif text-[15px] text-mist/70">{err}</p>
              <Button onClick={() => void loadFirst()}>重试</Button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-4 rounded-card border border-dashed border-indigo/25 bg-night/30 py-16 text-center">
              <Sparkles size={28} className="text-indigo-300/60" />
              <div>
                <p className="font-serif text-[16px] text-mist/70">作品墙还是空的。</p>
                <p className="mt-1 text-[13px] text-mist/40">去画一局，成为第一个留下作品的人。</p>
              </div>
              <Button variant="primary" onClick={() => navigate("/")}>
                <PenLine size={15} /> 去玩一局
              </Button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {items.map((item) => (
                  <GalleryCard key={item.id} item={item} onClick={() => setSelected(item)} />
                ))}
              </div>
              <div className="flex flex-col items-center gap-2 pt-2">
                <span className="text-[12px] text-mist/40">
                  已展示 {items.length} / {total} 件
                </span>
                {items.length < total && (
                  <Button onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? <Loader2 size={15} className="animate-spin" /> : null}
                    加载更多
                  </Button>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      <GalleryDetail
        item={selected}
        onClose={() => setSelected(null)}
        onToast={(m, t) => toast(m, t)}
      />
    </SceneStage>
  );
}

function GalleryCard({ item, onClick }: { item: GalleryItem; onClick: () => void }) {
  return (
    <SlotCard
      onClick={onClick}
      thumbnail={
        <div className="flex h-full w-full items-center justify-center bg-[#f7fafc] p-0.5">
          <svg viewBox="0 0 1000 1000" className="h-full w-full" preserveAspectRatio="xMidYMid meet">
            {item.strokes.slice(0, 60).map((s, i) =>
              s.points.length >= 2 ? (
                <path
                  key={i}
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
        </div>
      }
      title={item.word}
      subtitle={`${item.category} · ${authorName(item.drawerName)}`}
      meta={
        <>
          <span className="inline-flex items-center gap-1">
            <PenLine size={11} /> {item.commandCount} 条指令
          </span>
          <span>{formatDateShort(item.createdAt)}</span>
        </>
      }
    />
  );
}

function GalleryDetail({
  item,
  onClose,
  onToast,
}: {
  item: GalleryItem | null;
  onClose: () => void;
  onToast: (msg: string, tone: "success" | "error" | "info") => void;
}) {
  const [showCode, setShowCode] = useState(false);
  const [pngBusy, setPngBusy] = useState(false);

  const base = item ? `${slugFilename(item.word)}-${item.id}` : "turtle-drawing";

  const copyCommands = async () => {
    if (!item) return;
    const ok = await copyText(item.commands);
    onToast(ok ? "指令已复制" : "复制失败，请手动选择文本", ok ? "success" : "error");
  };

  const share = async () => {
    if (!item) return;
    const text = `龟画 · 作品「${item.word}」\n由 ${authorName(item.drawerName)} 用 ${item.commandCount} 条指令画出。\n来 龟画 用代码画画 → /gallery`;
    const ok = await copyText(text);
    onToast(ok ? "分享文案已复制" : "复制失败", ok ? "success" : "error");
  };

  const savePng = async () => {
    if (!item) return;
    setPngBusy(true);
    try {
      await downloadPng(item.strokes, base);
      onToast("PNG 已开始下载", "success");
    } catch (e) {
      onToast(errorMessage(e, "PNG 导出失败"), "error");
    } finally {
      setPngBusy(false);
    }
  };

  return (
    <Modal
      open={!!item}
      onClose={onClose}
      title={item ? `「${item.word}」` : ""}
      maxWidth="max-w-3xl"
    >
      {item && (
        <div className="flex flex-col gap-4 md:flex-row">
          <div className="w-full md:w-[52%]">
            <TurtleCanvas strokes={item.strokes} runId={1} animate label={`${item.word} 作品回放`} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex flex-col gap-1 text-[13px] text-mist/60">
              <span>
                作者 <span className="font-bold text-mist/85">{authorName(item.drawerName)}</span>
              </span>
              <span>
                类别 <span className="text-mist/80">{item.category}</span>
              </span>
              <span>
                指令数 <span className="tabular-nums text-mist/80">{item.commandCount}</span>
              </span>
              <span>创作于 {formatDateShort(item.createdAt)}</span>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={copyCommands}>
                <Copy size={14} /> 复制指令
              </Button>
              <Button size="sm" variant="ghost" onClick={() => downloadSvg(item.strokes, base)}>
                <Download size={14} /> SVG
              </Button>
              <Button size="sm" variant="ghost" onClick={savePng} disabled={pngBusy}>
                {pngBusy ? <Loader2 size={14} className="animate-spin" /> : <ImageIcon size={14} />}
                PNG
              </Button>
              <Button size="sm" variant="ghost" onClick={share}>
                <Share2 size={14} /> 分享
              </Button>
            </div>

            <div>
              <button
                type="button"
                onClick={() => setShowCode((v) => !v)}
                className="text-[12px] text-indigo-200/80 hover:text-indigo-200"
              >
                {showCode ? "收起源代码 ▲" : "查看源代码 ▼"}
              </button>
              {showCode && (
                <pre className="thin-scroll mt-2 max-h-56 overflow-auto rounded-md border border-indigo/20 bg-night/50 p-3 font-mono text-[12px] leading-relaxed text-mist/80">
                  {item.commands}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

function GallerySkeleton() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-card border border-indigo/15 bg-night/30 p-4">
          <div className="skeleton h-14 w-24 rounded-md" />
          <div className="flex-1">
            <div className="skeleton mb-2 h-4 w-24" />
            <div className="skeleton h-3 w-36" />
          </div>
        </div>
      ))}
    </div>
  );
}

// small helper kept for potential empty-state nav label
export function GalleryBackButton() {
  const navigate = useNavigate();
  return (
    <Button size="sm" variant="ghost" onClick={() => navigate(-1)}>
      <ArrowLeft size={14} /> 返回
    </Button>
  );
}
