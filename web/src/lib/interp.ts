// Lightweight client-side TurtleScript interpreter used ONLY for the daily
// question's local preview. The server's submission remains authoritative for
// pass/fail scoring. It mirrors docs/turtle-language.md kinematics/basic macros.

import type { Stroke } from "./types";
import { countCommands, parseToCards, type CardNode } from "./turtle";

interface TurtleState {
  x: number;
  y: number;
  h: number; // degrees, 0 = up, clockwise positive
  penDown: boolean;
  color: string;
  width: number;
}

export interface InterpResult {
  strokes: Stroke[];
  commandCount: number;
  warnings: string[];
}

export type InterpretOutcome =
  | ({ ok: true } & InterpResult)
  | { ok: false; message: string; line?: number };

function dir(h: number): [number, number] {
  const rad = (h * Math.PI) / 180;
  return [Math.sin(rad), -Math.cos(rad)];
}

// Match server's math.Round-based round2: half-away-from-zero, and normalise -0.
function round2(n: number): number {
  const scaled = n * 100;
  const r = (scaled < 0 ? -Math.round(-scaled) : Math.round(scaled)) / 100;
  return r === 0 ? 0 : r;
}

export function interpretSource(source: string): InterpretOutcome {
  const parsed = parseToCards(source);
  if (!parsed.ok) {
    return { ok: false, message: parsed.message, line: parsed.line };
  }
  const result = interpretCards(parsed.cards);
  return { ok: true, ...result };
}

export function interpretCards(cards: CardNode[]): InterpResult {
  const st: TurtleState = { x: 500, y: 500, h: 0, penDown: false, color: "#1a202c", width: 4 };
  const strokes: Stroke[] = [];
  let current: Stroke | null = null;
  const warnings = new Set<string>();

  const checkBounds = (x: number, y: number) => {
    if (x < -200 || x > 1200 || y < -200 || y > 1200) warnings.add("乌龟跑出了画布范围");
  };

  const endStroke = () => {
    if (current && current.points.length >= 2) strokes.push(current);
    current = null;
  };

  const ensureCurrent = () => {
    if (!current) {
      current = { color: st.color, width: st.width, points: [[round2(st.x), round2(st.y)]] };
    }
  };

  const lineTo = (nx: number, ny: number) => {
    if (st.penDown) {
      ensureCurrent();
      current!.points.push([round2(nx), round2(ny)]);
    }
    st.x = nx;
    st.y = ny;
    checkBounds(nx, ny);
  };

  const pushMacroStroke = (pts: [number, number][]) => {
    endStroke();
    // Bounds are checked against raw (pre-rounding) coordinates to match the server.
    pts.forEach((p) => checkBounds(p[0], p[1]));
    const rounded = pts.map((p) => [round2(p[0]), round2(p[1])] as [number, number]);
    if (rounded.length >= 2) strokes.push({ color: st.color, width: st.width, points: rounded });
  };

  const runCards = (list: CardNode[]) => {
    for (const card of list) {
      switch (card.kind) {
        case "pendown":
          st.penDown = true;
          break;
        case "penup":
          endStroke();
          st.penDown = false;
          break;
        case "forward": {
          const [dx, dy] = dir(st.h);
          const n = card.amount ?? 0;
          lineTo(st.x + dx * n, st.y + dy * n);
          break;
        }
        case "back": {
          const [dx, dy] = dir(st.h);
          const n = card.amount ?? 0;
          lineTo(st.x - dx * n, st.y - dy * n);
          break;
        }
        case "left":
          st.h -= card.amount ?? 0;
          break;
        case "right":
          st.h += card.amount ?? 0;
          break;
        case "color":
          endStroke();
          st.color = card.color ?? "#1a202c";
          break;
        case "width":
          endStroke();
          st.width = card.amount ?? 4;
          break;
        case "repeat": {
          const times = Math.max(0, Math.round(card.times ?? 0));
          for (let i = 0; i < times && i < 30; i++) {
            runCards(card.children ?? []);
            // keep current stroke continuous across iterations if pen is down
            if (st.penDown && current) {
              // continue same stroke; no-op
            }
          }
          break;
        }
        case "circle": {
          const r = card.amount ?? 0;
          const pts: [number, number][] = [];
          for (let i = 0; i <= 48; i++) {
            const a = (i / 48) * Math.PI * 2;
            pts.push([st.x + r * Math.cos(a), st.y + r * Math.sin(a)]);
          }
          pushMacroStroke(pts);
          break;
        }
        case "rect": {
          const w = card.amount ?? 0;
          const h = card.amount2 ?? 0;
          const sx = st.x;
          const sy = st.y;
          const [dx, dy] = dir(st.h);
          const [rx, ry] = dir(st.h + 90);
          const p0: [number, number] = [sx, sy];
          const p1: [number, number] = [sx + dx * h, sy + dy * h];
          const p2: [number, number] = [p1[0] + rx * w, p1[1] + ry * w];
          const p3: [number, number] = [p2[0] - dx * h, p2[1] - dy * h];
          pushMacroStroke([p0, p1, p2, p3, p0]);
          // macro returns to origin & heading
          break;
        }
        case "polygon": {
          const sides = Math.max(3, Math.min(12, Math.round(card.amount ?? 3)));
          const len = card.amount2 ?? 0;
          const pts: [number, number][] = [];
          let px = st.x;
          let py = st.y;
          let ph = (st.h * Math.PI) / 180;
          pts.push([px, py]);
          for (let i = 0; i < sides; i++) {
            px += Math.sin(ph) * len;
            py += -Math.cos(ph) * len;
            pts.push([px, py]);
            ph += (2 * Math.PI) / sides;
          }
          // Close exactly to avoid float drift; macro leaves state unchanged.
          pts[sides] = pts[0];
          pushMacroStroke(pts);
          break;
        }
        case "star": {
          const r = card.amount ?? 0;
          const inner = r * 0.381966;
          const pts: [number, number][] = [];
          const cx = st.x;
          const cy = st.y;
          for (let k = 0; k < 10; k++) {
            const rad = k % 2 === 1 ? inner : r;
            const ang = -Math.PI / 2 + (k * Math.PI) / 5;
            pts.push([cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)]);
          }
          pts.push(pts[0]);
          pushMacroStroke(pts);
          break;
        }
      }
    }
  };

  runCards(cards);
  endStroke();

  return {
    strokes,
    commandCount: countCommands(cards),
    warnings: Array.from(warnings),
  };
}
