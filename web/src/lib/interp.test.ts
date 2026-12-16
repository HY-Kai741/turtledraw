import { describe, it, expect } from "vitest";
import { interpretSource } from "./interp";
import type { Stroke } from "./types";

type Pt = [number, number];

function run(src: string) {
  const r = interpretSource(src);
  if (!r.ok) throw new Error(`解释失败: ${r.message} (line ${r.line})`);
  return r;
}

/** Assert each point matches the truth vector within 0.01 (inclusive) per axis. */
function expectPoints(actual: Pt[], expected: Pt[], where: string) {
  expect(actual.length, `${where}: 点数`).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    expect(Math.abs(actual[i][0] - expected[i][0]), `${where}: 点${i}.x`).toBeLessThanOrEqual(0.01);
    expect(Math.abs(actual[i][1] - expected[i][1]), `${where}: 点${i}.y`).toBeLessThanOrEqual(0.01);
  }
}

// Authoritative expectations captured from the server evaluator
// (server/internal/turtle, turtle.Eval) on a 1000x1000 canvas, origin top-left.
const STAR_80_AT_500_500: Pt[] = [
  [500, 420],
  [517.96, 475.28],
  [576.08, 475.28],
  [529.06, 509.44],
  [547.02, 564.72],
  [500, 530.56],
  [452.98, 564.72],
  [470.94, 509.44],
  [423.92, 475.28],
  [482.04, 475.28],
  [500, 420],
];

const STAR_80_AT_500_450: Pt[] = [
  [500, 370],
  [517.96, 425.28],
  [576.08, 425.28],
  [529.06, 459.44],
  [547.02, 514.72],
  [500, 480.56],
  [452.98, 514.72],
  [470.94, 459.44],
  [423.92, 425.28],
  [482.04, 425.28],
  [500, 370],
];

const POLYGON_5_80: Pt[] = [
  [500, 500],
  [500, 420],
  [576.08, 395.28],
  [623.11, 460],
  [576.08, 524.72],
  [500, 500],
];

const RECT_120_80: Pt[] = [
  [500, 500],
  [500, 420],
  [620, 420],
  [620, 500],
  [500, 500],
];

describe("每日题本地预览解释器：与服务端宏语义对齐", () => {
  it("画星形 80：10 个内外交替点 + 闭合回首点，共 11 点", () => {
    const { strokes } = run("画星形 80");
    expect(strokes.length).toBe(1);
    const s = strokes[0];
    expect(s.points.length).toBe(11);
    expectPoints(s.points, STAR_80_AT_500_500, "星形");
  });

  it("画多边形 5 80：精确闭合（首尾相同）且结束不改变位置/朝向", () => {
    const { strokes } = run("画多边形 5 80");
    expect(strokes.length).toBe(1);
    const pts = strokes[0].points;
    expect(pts.length).toBe(6);
    expectPoints(pts, POLYGON_5_80, "多边形");
    // exact closure, no float drift
    expect(pts[pts.length - 1]).toEqual(pts[0]);

    // After the polygon, 前进 50 must start from the original point (500,500)
    // along the original heading (up), proving the macro did not move the turtle.
    const seq = run("落笔\n前进 50\n画多边形 5 80\n前进 50");
    expect(seq.strokes.length).toBe(3);
    expect(seq.strokes[0].points).toEqual([
      [500, 500],
      [500, 450],
    ]);
    expectPoints(seq.strokes[1].points, POLYGON_5_80.map(([x, y]) => [x, y - 50] as Pt), "多边形@450");
    expect(seq.strokes[2].points).toEqual([
      [500, 450],
      [500, 400],
    ]);
  });

  it("画圆 60：49 段折线，以当前位置为圆心且不改状态", () => {
    const { strokes } = run("画圆 60");
    expect(strokes.length).toBe(1);
    const pts = strokes[0].points;
    expect(pts.length).toBe(49);
    expect(pts[0]).toEqual([560, 500]);
    expect(pts[24]).toEqual([440, 500]);
    expect(pts[48]).toEqual([560, 500]);
    // every sample is ~60px from the centre
    for (const [x, y] of pts) {
      const d = Math.hypot(x - 500, y - 500);
      expect(Math.abs(d - 60)).toBeLessThanOrEqual(0.01);
    }
  });

  it("画矩形 120 80：与服务端一致（起点→沿朝向→右转→闭合）", () => {
    const { strokes } = run("画矩形 120 80");
    expect(strokes.length).toBe(1);
    expectPoints(strokes[0].points, RECT_120_80, "矩形");
  });

  it("宏前落笔的半截线段被收尾为独立 stroke；宏不受抬笔影响", () => {
    // During pen-down: the partial trail before the macro is flushed separately,
    // and the star is still drawn.
    const drawn = run("落笔\n前进 50\n画星形 80");
    expect(drawn.strokes.length).toBe(2);
    expect(drawn.strokes[0].points).toEqual([
      [500, 500],
      [500, 450],
    ]);
    expectPoints(drawn.strokes[1].points, STAR_80_AT_500_450, "落笔后星形");

    // Same geometry with pen lifted — macros always draw regardless of pen state.
    const lifted = run("落笔\n前进 50\n抬笔\n画星形 80");
    expect(lifted.strokes.length).toBe(2);
    expect(lifted.strokes[0].points).toEqual([
      [500, 500],
      [500, 450],
    ]);
    expectPoints(lifted.strokes[1].points, STAR_80_AT_500_450, "抬笔后星形");
  });

  it("宏笔迹使用当前颜色与线宽（与笔状态无关）", () => {
    const r = run("颜色 #6366f1\n粗细 5\n画星形 80");
    expect(r.strokes.length).toBe(1);
    const s: Stroke = r.strokes[0];
    expect(s.color).toBe("#6366f1");
    expect(s.width).toBe(5);
  });
});
