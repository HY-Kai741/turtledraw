import { useId, useMemo } from "react";
import type { CSSProperties } from "react";

/**
 * 场景背景插画（纯 SVG / 内联样式）。
 *
 * 风格基准：design.md（夜海观测站里的绘图室，视觉小说风）。
 * 三套场景：harbor（首页夜海）、studio（夜晚室内绘图室）、dawn（黎明前观测站）。
 *
 * 布局约定：根节点 `absolute inset-0 z-0`，`aria-hidden`、`pointer-events-none`。
 * 调用方请把内容放进 `relative isolate` 容器、并置于 `z-10` 之上，详见 README。
 */

export type SceneVariant = "harbor" | "studio" | "dawn";

/* ------------------------------------------------------------------ *
 * 确定性星点：用固定种子生成，避免每次渲染抖动，也不依赖随机数。
 * ------------------------------------------------------------------ */

function mulberry32(seed: number) {
  return function next() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STAR_PALETTE_NIGHT = ["#f7fafc", "#e4e8ff", "#c7ccf7", "#a9b2f0"];
const STAR_PALETTE_DAWN = ["#f7fafc", "#f0e6ff", "#e8d9e6", "#ffe9c9"];

type Star = {
  x: number;
  y: number;
  r: number;
  o: number;
  dur: number;
  delay: number;
  twinkle: boolean;
  tint: string;
};

function StarField({
  seed,
  count,
  yMax,
  palette,
}: {
  seed: number;
  count: number;
  yMax: number;
  palette: string[];
}) {
  const stars = useMemo<Star[]>(() => {
    const rand = mulberry32(seed);
    const out: Star[] = [];
    for (let i = 0; i < count; i += 1) {
      out.push({
        x: Math.round(rand() * 1440),
        y: Math.round(rand() * yMax),
        r: 0.5 + rand() * 1.5,
        o: 0.18 + rand() * 0.55,
        dur: 9 + rand() * 11,
        delay: -rand() * 20,
        twinkle: rand() > 0.55,
        tint: palette[Math.floor(rand() * palette.length)] ?? "#f7fafc",
      });
    }
    return out;
  }, [seed, count, yMax, palette]);

  return (
    <g>
      {stars.map((s, i) =>
        s.twinkle ? (
          <circle
            key={i}
            cx={s.x}
            cy={s.y}
            r={s.r}
            fill={s.tint}
            className="td-twinkle"
            style={
              {
                "--td-o": s.o,
                "--td-dur": `${s.dur}s`,
                animationDelay: `${s.delay}s`,
              } as CSSProperties
            }
          />
        ) : (
          <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={s.tint} opacity={s.o} />
        ),
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ *
 * 共用剪影：穹顶龟影（8% 不透明度，底部对齐，不抢主体）。
 * ------------------------------------------------------------------ */

function DomeTurtle({
  cx,
  baseY,
  width,
  height,
  fill,
  opacity,
}: {
  cx: number;
  baseY: number;
  width: number;
  height: number;
  fill: string;
  opacity: number;
}) {
  const hw = width / 2;
  const topY = baseY - height;
  const shoulder = topY + height * 0.16;
  return (
    <g opacity={opacity} fill={fill}>
      {/* 圆顶龟壳 */}
      <path
        d={`M ${cx - hw} ${baseY}
            C ${cx - hw} ${shoulder}, ${cx - hw * 0.58} ${topY}, ${cx} ${topY}
            C ${cx + hw * 0.58} ${topY}, ${cx + hw} ${shoulder}, ${cx + hw} ${baseY} Z`}
      />
      {/* 探出的头 */}
      <ellipse
        cx={cx + hw * 0.86}
        cy={baseY - height * 0.3}
        rx={hw * 0.21}
        ry={height * 0.13}
      />
      {/* 两只脚 */}
      <ellipse cx={cx - hw * 0.6} cy={baseY - 6} rx={hw * 0.16} ry={14} />
      <ellipse cx={cx + hw * 0.42} cy={baseY - 6} rx={hw * 0.16} ry={14} />
    </g>
  );
}

/* ------------------------------------------------------------------ *
 * 噪点 / 暗角，增加纸面与空气的质感，避免死板平涂。
 * ------------------------------------------------------------------ */

function NoiseLayer({ uid }: { uid: string }) {
  return (
    <>
      <filter id={`${uid}-noise`} x="0" y="0" width="100%" height="100%">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.9"
          numOctaves="2"
          stitchTiles="stitch"
        />
        <feColorMatrix type="saturate" values="0" />
      </filter>
      <rect
        x="0"
        y="0"
        width="1440"
        height="900"
        fill="#ffffff"
        opacity="0.035"
        filter={`url(#${uid}-noise)`}
        style={{ mixBlendMode: "overlay" }}
      />
    </>
  );
}

function Vignette({ uid }: { uid: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-vig`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#04060f" stopOpacity="0.5" />
          <stop offset="24%" stopColor="#04060f" stopOpacity="0" />
          <stop offset="76%" stopColor="#04060f" stopOpacity="0" />
          <stop offset="100%" stopColor="#03050b" stopOpacity="0.62" />
        </linearGradient>
        <radialGradient id={`${uid}-vigSide`} cx="50%" cy="46%" r="72%">
          <stop offset="62%" stopColor="#03050b" stopOpacity="0" />
          <stop offset="100%" stopColor="#03050b" stopOpacity="0.55" />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width="1440" height="900" fill={`url(#${uid}-vig)`} />
      <rect x="0" y="0" width="1440" height="900" fill={`url(#${uid}-vigSide)`} />
    </>
  );
}

/* ------------------------------------------------------------------ *
 * 灯塔（含暖色光束）与远处观测站穹顶。
 * ------------------------------------------------------------------ */

function Lighthouse({
  uid,
  x,
  baseY,
  towerTop,
  beamLeft,
  beamRight,
  scale = 1,
}: {
  uid: string;
  x: number;
  baseY: number;
  towerTop: number;
  beamLeft: string;
  beamRight: string;
  scale?: number;
}) {
  const lampY = towerTop + 12;
  return (
    <g transform={`translate(${x} ${baseY}) scale(${scale})`}>
      {/* 悬崖 */}
      <path
        d="M-96 0 Q-52 -30 -10 -14 Q26 -34 66 -8 Q96 4 104 0 Z"
        fill="#080d20"
      />
      {/* 塔身 */}
      <path
        d={`M-18 0 L-11 ${towerTop - baseY} L11 ${towerTop - baseY} L18 0 Z`}
        fill="#0a1024"
      />
      {/* 观景台 */}
      <rect
        x={-16}
        y={towerTop - baseY - 4}
        width={32}
        height={9}
        rx={2}
        fill="#0a1024"
      />
      {/* 灯室 */}
      <path
        d={`M-9 ${towerTop - baseY - 22} L9 ${towerTop - baseY - 22} L14 ${towerTop - baseY - 4} L-14 ${towerTop - baseY - 4} Z`}
        fill="#0a1024"
      />
      {/* 灯光 */}
      <circle cx={0} cy={lampY - baseY} r={5} fill="#ffe6b8" opacity="0.95" />
      <circle
        cx={0}
        cy={lampY - baseY}
        r={16}
        fill="#ffe0a8"
        opacity="0.22"
        className="td-glow"
      />
      {/* 向右的暖色光束 */}
      <path
        d={`M0 ${lampY - baseY} ${beamRight} -34 ${beamRight} 20 Z`}
        fill={`url(#${uid}-beam)`}
        opacity="0.28"
      />
      {/* 向左的淡光束 */}
      <path
        d={`M0 ${lampY - baseY} ${beamLeft} -8 ${beamLeft} 30 Z`}
        fill={`url(#${uid}-beamL)`}
        opacity="0.14"
      />
    </g>
  );
}

function Observatory({ x, baseY }: { x: number; baseY: number }) {
  return (
    <g transform={`translate(${x} ${baseY})`} fill="#0a1024">
      <rect x={-46} y={-44} width={92} height={44} rx={2} />
      <path d="M-48 -44 A48 44 0 0 1 48 -44 Z" />
      <rect x={-3} y={-78} width={6} height={16} rx={2} />
      <circle cx={0} cy={-80} r={3} fill="#ffe6b8" opacity="0.85" />
      <rect x={-30} y={-30} width={12} height={12} rx={2} fill="#c9a86a" opacity="0.35" />
    </g>
  );
}

/* ------------------------------------------------------------------ *
 * harbor —— 首页夜海。
 * ------------------------------------------------------------------ */

function HarborScene({ uid }: { uid: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0a1130" />
          <stop offset="34%" stopColor="#131a44" />
          <stop offset="64%" stopColor="#232158" />
          <stop offset="86%" stopColor="#352e6c" />
          <stop offset="100%" stopColor="#43397a" />
        </linearGradient>
        <radialGradient id={`${uid}-moonGlow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#e2e6ff" stopOpacity="0.85" />
          <stop offset="30%" stopColor="#a9b2f0" stopOpacity="0.38" />
          <stop offset="70%" stopColor="#6f6fc0" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#6f6fc0" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-moon`} cx="42%" cy="38%" r="66%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="58%" stopColor="#f7fafc" />
          <stop offset="100%" stopColor="#cbd2ec" />
        </radialGradient>
        <linearGradient id={`${uid}-sea`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1c2452" />
          <stop offset="45%" stopColor="#121a3e" />
          <stop offset="100%" stopColor="#0a1130" />
        </linearGradient>
        <linearGradient id={`${uid}-reflect`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#dde2ff" stopOpacity="0.34" />
          <stop offset="55%" stopColor="#9aa2e0" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#9aa2e0" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`${uid}-horizon`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#5c50a0" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#5c50a0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-beam`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#ffe3b0" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#ffe3b0" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-beamL`} x1="1" y1="0" x2="0" y2="0">
          <stop offset="0%" stopColor="#ffe3b0" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#ffe3b0" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* 夜空 */}
      <rect x="0" y="0" width="1440" height="562" fill={`url(#${uid}-sky)`} />
      <ellipse cx="720" cy="556" rx="760" ry="150" fill={`url(#${uid}-horizon)`} />

      <StarField seed={11} count={64} yMax={500} palette={STAR_PALETTE_NIGHT} />

      {/* 月亮与柔光 */}
      <g>
        <circle cx="1124" cy="188" r="152" fill={`url(#${uid}-moonGlow)`} className="td-glow" />
        <circle cx="1124" cy="188" r="54" fill={`url(#${uid}-moon)`} />
        <circle cx="1108" cy="172" r="9" fill="#c9d1ea" opacity="0.45" />
        <circle cx="1142" cy="204" r="6" fill="#c9d1ea" opacity="0.35" />
        <circle cx="1132" cy="166" r="4" fill="#c9d1ea" opacity="0.3" />
      </g>

      {/* 远近两重远山 */}
      <path
        d="M0 562 L90 512 L180 540 L280 498 L380 542 L470 508 L560 548 L660 516 L760 552 L840 522 L940 552 L1020 520 L1120 548 L1210 516 L1300 546 L1390 522 L1440 540 L1440 562 Z"
        fill="#111736"
        opacity="0.9"
      />
      <path
        d="M0 562 L120 534 L240 556 L360 530 L480 558 L600 536 L720 560 L840 538 L960 560 L1080 540 L1200 560 L1320 542 L1440 558 L1440 562 Z"
        fill="#0b1130"
      />

      {/* 海面 */}
      <rect x="0" y="560" width="1440" height="340" fill={`url(#${uid}-sea)`} />
      <rect x="0" y="560" width="1440" height="2" fill="#9aa2e0" opacity="0.22" />

      {/* 月光在海面的倒影 */}
      <g>
        <path d="M1086 562 L1163 562 L1127 748 L1114 748 Z" fill={`url(#${uid}-reflect)`} />
        {[
          [1124, 586, 58, 2.4],
          [1116, 612, 42, 2],
          [1132, 640, 34, 1.8],
          [1122, 672, 26, 1.6],
          [1128, 706, 18, 1.4],
          [1120, 742, 12, 1.2],
        ].map(([x, y, w, h], i) => (
          <rect
            key={i}
            x={x - w / 2}
            y={y}
            width={w}
            height={h}
            rx={1}
            fill="#dfe4ff"
            opacity={0.34 - i * 0.04}
          />
        ))}
      </g>

      {/* 灯塔与观测站 */}
      <Lighthouse
        uid={uid}
        x={1034}
        baseY={560}
        towerTop={382}
        beamLeft="840"
        beamRight="1230"
      />
      <Observatory x={1264} baseY={560} />

      {/* 前景暗色礁石 */}
      <path
        d="M0 900 L0 788 Q130 762 250 802 Q372 842 486 900 Z"
        fill="#060a18"
      />
      <path
        d="M1440 900 L1440 806 Q1310 780 1196 822 Q1112 852 1032 900 Z"
        fill="#050813"
      />
      <path
        d="M180 900 Q300 856 470 892 L470 900 Z"
        fill="#04060f"
        opacity="0.8"
      />

      {/* 半透明穹顶龟影（8%） */}
      <DomeTurtle
        cx={720}
        baseY={900}
        width={244}
        height={306}
        fill="#e8ecff"
        opacity={0.08}
      />

      <Vignette uid={uid} />
      <NoiseLayer uid={uid} />
    </>
  );
}

/* ------------------------------------------------------------------ *
 * studio —— 夜晚室内绘图室（比 harbor 更暗）。
 * ------------------------------------------------------------------ */

function StudioScene({ uid }: { uid: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-wall`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#06091a" />
          <stop offset="55%" stopColor="#0b1130" />
          <stop offset="100%" stopColor="#101734" />
        </linearGradient>
        <linearGradient id={`${uid}-floor`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0a0f24" />
          <stop offset="100%" stopColor="#070a18" />
        </linearGradient>
        <linearGradient id={`${uid}-winSky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0c1332" />
          <stop offset="52%" stopColor="#1a2148" />
          <stop offset="100%" stopColor="#2b2a5e" />
        </linearGradient>
        <linearGradient id={`${uid}-winSea`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#151d44" />
          <stop offset="100%" stopColor="#090f2a" />
        </linearGradient>
        <radialGradient id={`${uid}-winMoonGlow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#e2e6ff" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#e2e6ff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-lampGlow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffcf8a" stopOpacity="0.55" />
          <stop offset="45%" stopColor="#e0a054" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#e0a054" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-beam`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#ffe3b0" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffe3b0" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-beamL`} x1="1" y1="0" x2="0" y2="0">
          <stop offset="0%" stopColor="#ffe3b0" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#ffe3b0" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${uid}-winClip`}>
          <rect x="892" y="96" width="452" height="418" rx="10" />
        </clipPath>
      </defs>

      {/* 墙与地面 */}
      <rect x="0" y="0" width="1440" height="900" fill={`url(#${uid}-wall)`} />
      <rect x="0" y="640" width="1440" height="260" fill={`url(#${uid}-floor)`} />

      {/* 少量室内漂浮星尘，弱化于夜景 */}
      <StarField seed={23} count={22} yMax={230} palette={STAR_PALETTE_NIGHT} />

      {/* 大窗：望见海与月、窗外灯塔光 */}
      <g>
        {/* 窗内景色（裁剪进窗框） */}
        <g clipPath={`url(#${uid}-winClip)`}>
          <rect x="892" y="96" width="452" height="418" fill={`url(#${uid}-winSky)`} />
          <circle cx="1244" cy="190" r="46" fill="#f7fafc" opacity="0.9" />
          <circle cx="1244" cy="190" r="70" fill={`url(#${uid}-winMoonGlow)`} className="td-glow" />
          <StarField seed={41} count={16} yMax={300} palette={STAR_PALETTE_NIGHT} />
          {/* 海平线 */}
          <rect x="892" y="392" width="452" height="122" fill={`url(#${uid}-winSea)`} />
          <rect x="892" y="391" width="452" height="2" fill="#9aa2e0" opacity="0.2" />
          {/* 窗外远处灯塔 */}
          <g transform="translate(980 392)">
            <path d="M-6 0 L-3 -46 L3 -46 L6 0 Z" fill="#0a1024" />
            <circle cx="0" cy="-48" r="4" fill="#ffe6b8" opacity="0.9" />
            <path d="M0 -48 L96 -74 L96 -34 Z" fill={`url(#${uid}-beam)`} opacity="0.35" />
          </g>
          {/* 月光海面倒影 */}
          <rect x="1218" y="394" width="52" height="120" fill="#dde2ff" opacity="0.08" />
        </g>

        {/* 窗框 */}
        <rect
          x="884"
          y="88"
          width="468"
          height="434"
          rx="14"
          fill="none"
          stroke="#050813"
          strokeWidth="14"
        />
        {/* 窗棂 */}
        <rect x="1114" y="96" width="7" height="418" fill="#050813" />
        <rect x="892" y="300" width="452" height="7" fill="#050813" />
      </g>

      {/* 左侧书架剪影 */}
      <g fill="#070b1c">
        <rect x="28" y="148" width="220" height="474" rx="4" />
      </g>
      <g stroke="#0d1330" strokeWidth="3">
        <line x1="34" y1="266" x2="242" y2="266" />
        <line x1="34" y1="386" x2="242" y2="386" />
        <line x1="34" y1="506" x2="242" y2="506" />
      </g>
      {/* 书脊，低饱和点缀 */}
      <g opacity="0.6">
        {[
          [42, 190, 12, "#31396b"],
          [60, 184, 10, "#3c2f5e"],
          [76, 196, 14, "#2f4460"],
          [96, 188, 9, "#432f4f"],
          [112, 194, 12, "#2c3a5c"],
          [40, 314, 11, "#333a66"],
          [58, 308, 13, "#3d3556"],
          [78, 318, 10, "#2e4260"],
          [96, 310, 12, "#42304d"],
          [42, 436, 12, "#303a62"],
          [62, 430, 10, "#3a3358"],
          [80, 440, 13, "#2c405c"],
        ].map(([x, y, w, c], i) => (
          <rect key={i} x={x as number} y={y as number} width={w as number} height={62} rx={2} fill={c as string} />
        ))}
      </g>

      {/* 悬挂的星图卷轴剪影 */}
      <g transform="translate(300 60)">
        <rect x="-4" y="-4" width="8" height="30" fill="#050813" />
        <rect x="-52" y="24" width="104" height="250" rx="6" fill="#0a1022" opacity="0.85" />
        <g stroke="#7f8bd6" strokeWidth="1" opacity="0.18">
          <line x1="-42" y1="70" x2="42" y2="70" />
          <line x1="-42" y1="130" x2="42" y2="130" />
          <line x1="-42" y1="190" x2="42" y2="190" />
          <line x1="-42" y1="250" x2="42" y2="250" />
          <line x1="-14" y1="34" x2="-14" y2="264" />
          <line x1="24" y1="34" x2="24" y2="264" />
        </g>
        <g fill="#c9d2f7" opacity="0.4">
          <circle cx="-20" cy="86" r="2" />
          <circle cx="10" cy="118" r="1.6" />
          <circle cx="30" cy="74" r="1.8" />
          <circle cx="-6" cy="168" r="2.2" />
          <circle cx="26" cy="206" r="1.5" />
          <circle cx="-28" cy="222" r="1.7" />
          <path d="M-20 86 L10 118 L30 74" fill="none" stroke="#c9d2f7" strokeOpacity="0.2" strokeWidth="1" />
          <path d="M-6 168 L26 206 L-28 222" fill="none" stroke="#c9d2f7" strokeOpacity="0.18" strokeWidth="1" />
        </g>
      </g>

      {/* 桌面 */}
      <path d="M60 704 L900 704 L880 738 L80 738 Z" fill="#080d20" />
      <rect x="150" y="738" width="18" height="120" fill="#060a18" />
      <rect x="800" y="738" width="18" height="120" fill="#060a18" />

      {/* 画架与画布剪影 */}
      <g>
        <path d="M392 736 L470 470" stroke="#0a1024" strokeWidth="9" strokeLinecap="round" />
        <path d="M470 470 L548 736" stroke="#0a1024" strokeWidth="9" strokeLinecap="round" />
        <path d="M404 640 L536 640" stroke="#0a1024" strokeWidth="7" strokeLinecap="round" />
        <rect x="378" y="470" width="184" height="150" rx="6" fill="#0e1430" stroke="#5a63a8" strokeOpacity="0.16" strokeWidth="1.5" />
        <rect x="392" y="484" width="156" height="122" rx="4" fill="#141c3e" opacity="0.7" />
      </g>

      {/* 纸堆 */}
      <g>
        <rect x="640" y="686" width="132" height="10" rx="2" fill="#c9d2ec" opacity="0.14" />
        <rect x="648" y="676" width="120" height="10" rx="2" fill="#c9d2ec" opacity="0.11" />
        <rect x="644" y="666" width="128" height="10" rx="2" fill="#c9d2ec" opacity="0.09" />
      </g>

      {/* 暖色台灯 + 微光 */}
      <g>
        <ellipse cx="726" cy="640" rx="210" ry="150" fill={`url(#${uid}-lampGlow)`} className="td-lamp" />
        <rect x="716" y="640" width="10" height="66" fill="#0a1022" />
        <ellipse cx="721" cy="706" rx="34" ry="8" fill="#0a1022" />
        <path d="M688 654 Q700 618 758 618 Q748 646 754 654 Z" fill="#0c1226" />
        <ellipse cx="722" cy="654" rx="24" ry="6" fill="#ffd79a" opacity="0.75" />
      </g>

      {/* 半透明穹顶龟影（8%） */}
      <DomeTurtle
        cx={720}
        baseY={900}
        width={236}
        height={300}
        fill="#e8ecff"
        opacity={0.08}
      />

      <Vignette uid={uid} />
      <NoiseLayer uid={uid} />
    </>
  );
}

/* ------------------------------------------------------------------ *
 * dawn —— 观测站的黎明前（同一个场景，色调偏低饱和紫粉 / 琥珀）。
 * ------------------------------------------------------------------ */

function DawnScene({ uid }: { uid: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0e1634" />
          <stop offset="34%" stopColor="#20214a" />
          <stop offset="62%" stopColor="#3f3560" />
          <stop offset="84%" stopColor="#5e4666" />
          <stop offset="100%" stopColor="#7a5566" />
        </linearGradient>
        <radialGradient id={`${uid}-dawnGlow`} cx="50%" cy="100%" r="80%">
          <stop offset="0%" stopColor="#c98a6e" stopOpacity="0.4" />
          <stop offset="55%" stopColor="#8a5e6e" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#8a5e6e" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-moonGlow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#f0e8d8" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#f0e8d8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-star`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fdf6e6" stopOpacity="0.95" />
          <stop offset="40%" stopColor="#f3e2c2" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#f3e2c2" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-sea`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#232a56" />
          <stop offset="45%" stopColor="#161d44" />
          <stop offset="100%" stopColor="#0a1130" />
        </linearGradient>
        <linearGradient id={`${uid}-shimmer`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#e6c7b4" stopOpacity="0.5" />
          <stop offset="60%" stopColor="#c99a92" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#c99a92" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-beam`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#ffdcae" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#ffdcae" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-beamL`} x1="1" y1="0" x2="0" y2="0">
          <stop offset="0%" stopColor="#ffdcae" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#ffdcae" stopOpacity="0" />
        </linearGradient>
        <mask id={`${uid}-crescent`}>
          <rect x="0" y="0" width="1440" height="900" fill="#000000" />
          <circle cx="392" cy="176" r="44" fill="#ffffff" />
          <circle cx="414" cy="162" r="40" fill="#000000" />
        </mask>
      </defs>

      {/* 黎明前的天空 */}
      <rect x="0" y="0" width="1440" height="562" fill={`url(#${uid}-sky)`} />
      <ellipse cx="720" cy="562" rx="820" ry="210" fill={`url(#${uid}-dawnGlow)`} />

      <StarField seed={7} count={40} yMax={470} palette={STAR_PALETTE_DAWN} />

      {/* 残月 */}
      <g>
        <circle cx="392" cy="176" r="86" fill={`url(#${uid}-moonGlow)`} />
        <circle cx="392" cy="176" r="44" fill="#f2e9d8" mask={`url(#${uid}-crescent)`} />
      </g>

      {/* 启明星（十字柔光） */}
      <g>
        <circle cx="1032" cy="128" r="34" fill={`url(#${uid}-star)`} className="td-glow" />
        <circle cx="1032" cy="128" r="3.2" fill="#fdf7ea" />
        <rect x="1029" y="112" width="6" height="32" rx="3" fill="#fdf7ea" opacity="0.5" />
        <rect x="1016" y="125" width="32" height="6" rx="3" fill="#fdf7ea" opacity="0.5" />
      </g>

      {/* 远山 */}
      <path
        d="M0 562 L100 516 L196 542 L300 500 L398 544 L494 510 L590 550 L690 518 L790 554 L868 524 L962 552 L1046 518 L1140 548 L1230 514 L1318 546 L1400 524 L1440 540 L1440 562 Z"
        fill="#1a1838"
        opacity="0.92"
      />
      <path
        d="M0 562 L128 536 L248 558 L368 532 L488 560 L608 538 L728 562 L848 540 L968 560 L1088 542 L1208 560 L1328 544 L1440 558 L1440 562 Z"
        fill="#0e0f28"
      />

      {/* 海面 + 微光 */}
      <rect x="0" y="560" width="1440" height="340" fill={`url(#${uid}-sea)`} />
      <rect x="0" y="560" width="1440" height="2" fill="#d8b7b0" opacity="0.28" />
      <g>
        <path d="M348 562 L438 562 L404 716 L386 716 Z" fill={`url(#${uid}-shimmer)`} opacity="0.6" />
        {[
          [392, 590, 62, 2.2],
          [384, 620, 44, 1.8],
          [400, 652, 30, 1.6],
          [390, 690, 20, 1.3],
        ].map(([x, y, w, h], i) => (
          <rect
            key={i}
            x={(x as number) - (w as number) / 2}
            y={y as number}
            width={w as number}
            height={h as number}
            rx={1}
            fill="#e8cabb"
            opacity={0.26 - i * 0.04}
          />
        ))}
      </g>

      {/* 灯塔与观测站剪影 */}
      <Lighthouse
        uid={uid}
        x={1074}
        baseY={560}
        towerTop={388}
        beamLeft="900"
        beamRight="1270"
      />
      <Observatory x={1298} baseY={560} />

      {/* 前景礁石 */}
      <path d="M0 900 L0 800 Q140 774 262 812 Q386 850 500 900 Z" fill="#090c20" />
      <path d="M1440 900 L1440 812 Q1304 786 1190 826 Q1104 856 1020 900 Z" fill="#070a1a" />

      {/* 半透明穹顶龟影（8%） */}
      <DomeTurtle
        cx={720}
        baseY={900}
        width={244}
        height={306}
        fill="#f3e6da"
        opacity={0.08}
      />

      <Vignette uid={uid} />
      <NoiseLayer uid={uid} />
    </>
  );
}

/* ------------------------------------------------------------------ *
 * 动画样式：幅度小、周期长；reduced-motion 时全部关闭。
 * ------------------------------------------------------------------ */

function SceneStyles() {
  return (
    <style>{`
      .td-twinkle { animation: td-twinkle var(--td-dur, 12s) ease-in-out infinite; }
      @keyframes td-twinkle {
        0%, 100% { opacity: var(--td-o, 0.6); }
        50% { opacity: calc(var(--td-o, 0.6) * 0.3); }
      }
      .td-glow { animation: td-glow 16s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
      @keyframes td-glow {
        0%, 100% { opacity: 0.72; transform: scale(1); }
        50% { opacity: 1; transform: scale(1.05); }
      }
      .td-lamp { animation: td-lamp 12s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
      @keyframes td-lamp {
        0%, 100% { opacity: 0.85; transform: scale(1); }
        46% { opacity: 1; transform: scale(1.03); }
        72% { opacity: 0.92; transform: scale(1.01); }
      }
      @media (prefers-reduced-motion: reduce) {
        .td-twinkle, .td-glow, .td-lamp { animation: none !important; }
      }
    `}</style>
  );
}

export function SceneBackdrop(props: {
  variant?: SceneVariant;
  dim?: boolean;
  className?: string;
}): JSX.Element {
  const { variant = "harbor", dim = false, className } = props;
  const uid = useId().replace(/[:]/g, "");

  return (
    <div
      aria-hidden="true"
      className={[
        "pointer-events-none absolute inset-0 z-0 overflow-hidden",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ backgroundColor: "#06091a" }}
    >
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        focusable="false"
        role="presentation"
        aria-hidden="true"
      >
        <SceneStyles />
        {variant === "harbor" && <HarborScene uid={uid} />}
        {variant === "studio" && <StudioScene uid={uid} />}
        {variant === "dawn" && <DawnScene uid={uid} />}
      </svg>

      {dim && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{ backgroundColor: "rgba(11, 19, 48, 0.3)" }}
        />
      )}
    </div>
  );
}
