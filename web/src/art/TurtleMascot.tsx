import { useId } from "react";

/**
 * 向导「阿龟」—— TurtleDraw 的吉祥物。
 *
 * 纯 SVG，配色取自 design.md（靛蓝 / 雾白 / 心粉 / 信任绿点缀）。
 * 组件自身不做无限动画；需要浮动效果时由调用方通过 className 添加（见 README）。
 */

export type TurtleMood = "idle" | "happy" | "thinking" | "oops";

const INK = "#1b2340";

export function TurtleMascot(props: {
  mood?: TurtleMood;
  size?: number;
  className?: string;
}): JSX.Element {
  const { mood = "idle", size = 160, className } = props;
  const uid = useId().replace(/[:]/g, "");

  // oops 时歪头，thinking 时轻微上仰，作为表情之外的第二重信号。
  const headTilt =
    mood === "oops" ? "rotate(-8 100 96)" : mood === "thinking" ? "rotate(-3 100 96)" : undefined;

  return (
    <svg
      viewBox="0 0 200 200"
      width={size}
      height={size}
      role="img"
      aria-label="阿龟"
      focusable="false"
      className={className}
      style={{ overflow: "visible" }}
    >
      <defs>
        <radialGradient id={`${uid}-shell`} cx="36%" cy="30%" r="82%">
          <stop offset="0%" stopColor="#8a8cf7" />
          <stop offset="46%" stopColor="#6b6bf0" />
          <stop offset="100%" stopColor="#4a41d6" />
        </radialGradient>
        <radialGradient id={`${uid}-body`} cx="42%" cy="34%" r="80%">
          <stop offset="0%" stopColor="#4e5f84" />
          <stop offset="100%" stopColor="#2f3a56" />
        </radialGradient>
        <linearGradient id={`${uid}-feather`} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#c7cff5" />
          <stop offset="100%" stopColor="#f7fafc" />
        </linearGradient>
      </defs>

      {/* 地面投影 */}
      <ellipse cx="100" cy="184" rx="64" ry="9" fill="#6366f1" opacity="0.16" />

      {/* 后脚 */}
      <ellipse cx="76" cy="172" rx="17" ry="10" fill="#2a3450" />
      <ellipse cx="124" cy="172" rx="17" ry="10" fill="#2a3450" />

      {/* 龟壳 */}
      <g>
        <ellipse cx="100" cy="124" rx="61" ry="53" fill={`url(#${uid}-shell)`} />
        <ellipse
          cx="100"
          cy="124"
          rx="61"
          ry="53"
          fill="none"
          stroke="#e9edff"
          strokeOpacity="0.28"
          strokeWidth="2"
        />
        {/* 壳甲纹路 */}
        <g
          fill="none"
          stroke="#eef1ff"
          strokeOpacity="0.32"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M100 71 L100 177" />
          <path d="M100 72 C74 90 66 118 64 160" />
          <path d="M100 72 C126 90 134 118 136 160" />
          <path d="M62 124 C84 112 116 112 138 124" />
        </g>
        {/* 中心小六边形 + 信任绿印记 */}
        <path
          d="M100 104 L114 112 L114 128 L100 136 L86 128 L86 112 Z"
          fill="#3f38b8"
          fillOpacity="0.45"
          stroke="#eef1ff"
          strokeOpacity="0.28"
          strokeWidth="1.6"
        />
        <circle cx="100" cy="120" r="5" fill="#10b981" opacity="0.9" />
        <circle cx="100" cy="120" r="5" fill="none" stroke="#d6fff2" strokeOpacity="0.7" strokeWidth="1" />
      </g>

      {/* 头 + 面部（随 mood 倾斜） */}
      <g transform={headTilt}>
        {/* 脖颈 */}
        <rect x="86" y="88" width="28" height="30" rx="12" fill={`url(#${uid}-body)`} />
        {/* 头 */}
        <circle cx="100" cy="64" r="31" fill={`url(#${uid}-body)`} />
        <circle cx="100" cy="64" r="31" fill="none" stroke="#dfe6ff" strokeOpacity="0.16" strokeWidth="1.5" />

        <Face mood={mood} />
      </g>

      {/* 前鳍 */}
      <ellipse cx="45" cy="128" rx="18" ry="11" fill="#33405e" transform="rotate(-22 45 128)" />
      <ellipse cx="155" cy="128" rx="18" ry="11" fill="#33405e" transform="rotate(22 155 128)" />

      {/* 羽毛笔（识别特征） */}
      <g>
        <path
          d="M150 148 C153 120 163 96 185 80 C177 110 167 134 150 148 Z"
          fill={`url(#${uid}-feather)`}
        />
        <path
          d="M150 148 C153 120 163 96 185 80"
          fill="none"
          stroke="#7f88bf"
          strokeOpacity="0.5"
          strokeWidth="1.2"
        />
        <path d="M150 148 L141 160 L147 151 Z" fill="#4f46e5" />
        <circle cx="143.5" cy="157" r="1.6" fill="#ec4899" />
      </g>
    </svg>
  );
}

/* ------------------------------------------------------------------ *
 * 表情差分：idle / happy / thinking / oops
 * ------------------------------------------------------------------ */

function Face({ mood }: { mood: TurtleMood }) {
  const blush = (
    <>
      <ellipse cx="80" cy="75" rx="6.5" ry="4" fill="#ec4899" opacity="0.5" />
      <ellipse cx="120" cy="75" rx="6.5" ry="4" fill="#ec4899" opacity="0.5" />
    </>
  );

  if (mood === "happy") {
    return (
      <g>
        {blush}
        {/* 弯眼 */}
        <path d="M81 63 Q87 55 93 63" fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />
        <path d="M107 63 Q113 55 119 63" fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />
        {/* 笑口 */}
        <path d="M89 75 Q100 88 111 75" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      </g>
    );
  }

  if (mood === "thinking") {
    return (
      <g>
        {/* 眼白 + 上望瞳孔 */}
        <ellipse cx="88" cy="62" rx="6" ry="7" fill="#f7fafc" />
        <ellipse cx="112" cy="62" rx="6" ry="7" fill="#f7fafc" />
        <circle cx="88.5" cy="59" r="2.8" fill={INK} />
        <circle cx="111.5" cy="59" r="2.8" fill={INK} />
        {/* 微抬的眉 */}
        <path d="M81 52 Q88 48 95 51" fill="none" stroke={INK} strokeOpacity="0.5" strokeWidth="2" strokeLinecap="round" />
        <path d="M105 51 Q112 48 119 52" fill="none" stroke={INK} strokeOpacity="0.5" strokeWidth="2" strokeLinecap="round" />
        {/* 小嘴 */}
        <path d="M95 78 Q100 75 105 78" fill="none" stroke={INK} strokeWidth="2.6" strokeLinecap="round" />
        {/* 问号 + 星点 */}
        <g transform="translate(146 30)">
          <path
            d="M2 6 Q2 0 9 0 Q16 0 16 7 Q16 12 10 14 L10 18"
            fill="none"
            stroke="#a9b2f0"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="10" cy="23" r="1.9" fill="#a9b2f0" />
        </g>
        <circle cx="136" cy="52" r="2" fill="#c9d2f7" opacity="0.85" />
        <circle cx="158" cy="46" r="1.4" fill="#c9d2f7" opacity="0.7" />
      </g>
    );
  }

  if (mood === "oops") {
    return (
      <g>
        {blush}
        {/* 担忧的眼 + 内八眉 */}
        <ellipse cx="88" cy="63" rx="5" ry="6" fill="#f7fafc" />
        <ellipse cx="112" cy="63" rx="5" ry="6" fill="#f7fafc" />
        <circle cx="88" cy="65" r="2.4" fill={INK} />
        <circle cx="112" cy="65" r="2.4" fill={INK} />
        <path d="M81 54 L93 59" fill="none" stroke={INK} strokeOpacity="0.6" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M119 54 L107 59" fill="none" stroke={INK} strokeOpacity="0.6" strokeWidth="2.2" strokeLinecap="round" />
        {/* 波浪嘴 */}
        <path d="M91 79 Q95 75 100 79 Q105 83 109 79" fill="none" stroke={INK} strokeWidth="2.6" strokeLinecap="round" />
        {/* 汗滴 */}
        <path
          d="M140 52 C140 52 134 60 136 64 C137 67 143 67 144 64 C146 60 140 52 140 52 Z"
          fill="#bcd9ff"
          opacity="0.9"
        />
        <path d="M139 57 C138 59 138 61 139 62" fill="none" stroke="#eaf4ff" strokeWidth="1.2" strokeLinecap="round" />
      </g>
    );
  }

  // idle
  return (
    <g>
      {/* 平静眼 */}
      <ellipse cx="88" cy="63" rx="5.2" ry="6.2" fill={INK} />
      <ellipse cx="112" cy="63" rx="5.2" ry="6.2" fill={INK} />
      <circle cx="86.4" cy="60.6" r="1.7" fill="#ffffff" opacity="0.9" />
      <circle cx="110.4" cy="60.6" r="1.7" fill="#ffffff" opacity="0.9" />
      {/* 浅笑 */}
      <path d="M92 77 Q100 83 108 77" fill="none" stroke={INK} strokeWidth="2.8" strokeLinecap="round" />
    </g>
  );
}
