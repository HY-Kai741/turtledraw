import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import type { Stroke } from "@/lib/types";

export interface TurtleCanvasProps {
  strokes: Stroke[];
  /** Changing runId replays the draw animation. */
  runId?: number;
  className?: string;
  showGrid?: boolean;
  /** Disable entry animation (e.g. tiny thumbnails). */
  animate?: boolean;
  /** Accessible label. */
  label?: string;
}

function segLength(a: [number, number], b: [number, number]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function strokeLength(stroke: Stroke): number {
  let total = 0;
  for (let i = 1; i < stroke.points.length; i++) {
    total += segLength(stroke.points[i - 1], stroke.points[i]);
  }
  return total;
}

/**
 * Renders server strokes inside a 1000×1000 paper stage with per-stroke draw
 * animation. Respects reduced motion (renders final state instantly).
 */
export function TurtleCanvas({
  strokes,
  runId = 0,
  className,
  showGrid,
  animate = true,
  label = "画布",
}: TurtleCanvasProps) {
  const reduced = useReducedMotion();
  const [go, setGo] = useState(false);
  const firstRender = useRef(true);

  const timings = useMemo(() => {
    const lengths = strokes.map(strokeLength);
    const total = lengths.reduce((a, b) => a + b, 0) || 1;
    const totalDuration = Math.min(2.4, Math.max(1.2, 1.2 + total / 9000));
    let cum = 0;
    return strokes.map((_, i) => {
      const len = lengths[i];
      const start = (cum / total) * totalDuration;
      const dur = Math.max(0.12, (len / total) * totalDuration);
      cum += len;
      return { start, dur };
    });
  }, [strokes]);

  useEffect(() => {
    if (!animate || reduced) {
      setGo(true);
      firstRender.current = false;
      return;
    }
    setGo(false);
    firstRender.current = false;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [runId, animate, reduced]);

  const animated = animate && !reduced;
  const lastStroke = strokes[strokes.length - 1];
  const tip = lastStroke?.points[lastStroke.points.length - 1];

  return (
    <div
      className={cn(
        "paper relative aspect-square w-full overflow-hidden rounded-card border border-indigo/25 shadow-card",
        className,
      )}
      role="img"
      aria-label={label}
    >
      <svg
        viewBox="0 0 1000 1000"
        className="h-full w-full"
        preserveAspectRatio="xMidYMid meet"
        key={runId}
      >
        {showGrid && (
          <g stroke="rgba(26,32,44,0.06)" strokeWidth={1}>
            {Array.from({ length: 9 }).map((_, i) => (
              <line key={`v${i}`} x1={(i + 1) * 100} y1={0} x2={(i + 1) * 100} y2={1000} />
            ))}
            {Array.from({ length: 9 }).map((_, i) => (
              <line key={`h${i}`} x1={0} y1={(i + 1) * 100} x2={1000} y2={(i + 1) * 100} />
            ))}
          </g>
        )}
        {strokes.map((stroke, si) => {
          if (stroke.points.length < 2) return null;
          const d = stroke.points
            .map((p, i) => `${i === 0 ? "M" : "L"}${p[0]} ${p[1]}`)
            .join(" ");
          const len = Math.max(1, strokeLength(stroke));
          const t = timings[si];
          return (
            <path
              key={`${runId}-${si}`}
              d={d}
              fill="none"
              stroke={stroke.color}
              strokeWidth={stroke.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={
                animated
                  ? {
                      strokeDasharray: len,
                      strokeDashoffset: go ? 0 : len,
                      transition: `stroke-dashoffset ${t.dur}s ease ${t.start}s`,
                    }
                  : undefined
              }
            />
          );
        })}
        {tip && (
          <circle cx={tip[0]} cy={tip[1]} r={7} fill="rgba(99,102,241,0.55)" stroke="#fff" strokeWidth={2} />
        )}
      </svg>
      {strokes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="select-none font-serif text-[14px] text-night/25">画布还空着</span>
        </div>
      )}
    </div>
  );
}
