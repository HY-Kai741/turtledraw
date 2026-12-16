import type { Stroke } from "./types";

// ---------- time / number ----------

export function formatClock(totalMs: number): string {
  const clamped = Math.max(0, Math.ceil(totalMs / 1000));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatSeconds(ms: number): string {
  return `${Math.max(0, Math.ceil(ms / 1000))}s`;
}

export function formatDateCN(input: number | string): string {
  const d = typeof input === "number" ? new Date(input) : new Date(input + "T00:00:00");
  if (Number.isNaN(d.getTime())) return String(input);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function formatDateShort(input: number): string {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = (d.getMonth() + 1).toString().padStart(2, "0");
  const day = d.getDate().toString().padStart(2, "0");
  return `${y}.${m}.${day}`;
}

export function starString(stars: number): string {
  const n = Math.max(0, Math.min(3, Math.round(stars)));
  return "★".repeat(n) + "☆".repeat(3 - n);
}

// ---------- clipboard ----------

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  // Fallback: select a temporary textarea and use execCommand.
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// ---------- share copy ----------

export interface DailyShareInput {
  date: string;
  title: string;
  stars: number;
  commandCount: number;
  par: number;
}

export function buildDailyShareText(input: DailyShareInput): string {
  const starText = starString(input.stars);
  return [
    `龟画 · 每日一题《${input.title}》`,
    `${input.date} · ${starText}`,
    `用 ${input.commandCount} 条指令画成（参考 ${input.par} 条）`,
    `来 龟画 用代码画画 → /daily`,
  ].join("\n");
}

export interface RoomShareInput {
  roundNumber: number;
  totalRounds: number;
  word: string;
  category: string;
  drawerName: string;
  guessedCount: number;
  scoreLine?: string;
}

/** Deliberately avoids spoiling: for live rounds callers pass an egg-style blurb. */
export function buildRoomShareText(input: RoomShareInput): string {
  const lines = [
    `我在 龟画 的第 ${input.roundNumber}/${input.totalRounds} 轮用代码画了一幅画。`,
    `${input.guessedCount} 位朋友猜出了答案。`,
  ];
  if (input.scoreLine) lines.push(input.scoreLine);
  lines.push("来 龟画 一起用代码画画 → /");
  return lines.join("\n");
}

export function buildResultShareText(input: {
  word: string;
  category: string;
  drawerName: string;
  correctCount: number;
  roundNumber: number;
  totalRounds: number;
}): string {
  return [
    `龟画 · 第 ${input.roundNumber}/${input.totalRounds} 轮`,
    `${input.drawerName} 画出了「${input.word}」（${input.category}）`,
    `${input.correctCount} 位朋友猜中。来 龟画 用代码画画 → /`,
  ].join("\n");
}

// ---------- SVG export ----------

const PAPER_BG = "#f7fafc";

export function strokesToSvg(strokes: Stroke[], size = 1000): string {
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">`,
  );
  parts.push(`<rect width="${size}" height="${size}" fill="${PAPER_BG}"/>`);
  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length < 2) continue;
    const d = stroke.points
      .map((p, i) => `${i === 0 ? "M" : "L"}${round2(p[0])} ${round2(p[1])}`)
      .join(" ");
    parts.push(
      `<path d="${d}" fill="none" stroke="${stroke.color}" stroke-width="${stroke.width}" ` +
        `stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }
  parts.push(`</svg>`);
  return parts.join("");
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function downloadSvg(strokes: Stroke[], filename: string): void {
  const svg = strokesToSvg(strokes);
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  triggerDownload(URL.createObjectURL(blob), filename.endsWith(".svg") ? filename : `${filename}.svg`, true);
}

/** Rasterize strokes to a PNG via canvas at 2x resolution. */
export async function downloadPng(strokes: Stroke[], filename: string, size = 1000): Promise<void> {
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = size * scale;
  canvas.height = size * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  ctx.scale(scale, scale);
  ctx.fillStyle = PAPER_BG;
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length < 2) continue;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.beginPath();
    stroke.points.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p[0], p[1]);
      else ctx.lineTo(p[0], p[1]);
    });
    ctx.stroke();
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG 生成失败");
  triggerDownload(URL.createObjectURL(blob), filename.endsWith(".png") ? filename : `${filename}.png`, true);
}

function triggerDownload(href: string, filename: string, revoke: boolean): void {
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (revoke) {
    window.setTimeout(() => URL.revokeObjectURL(href), 2000);
  }
}

export function slugFilename(base: string): string {
  const cleaned = base.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "");
  return cleaned || "turtle-drawing";
}

export function timeAgo(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} 天前`;
  return formatDateShort(ts);
}
