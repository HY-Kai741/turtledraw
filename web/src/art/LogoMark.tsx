import { useId } from "react";

/**
 * 龟画 TurtleDraw 标志：龟壳 + 钢笔尖。
 * 主色叙事靛蓝 #6366f1，雾白线条，心粉点缀；24–48px 下仍可辨识。
 * 与 web/public/favicon.svg 同构。
 */

export function LogoMark(props: { size?: number; className?: string }): JSX.Element {
  const { size = 32, className } = props;
  const uid = useId().replace(/[:]/g, "");

  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      role="img"
      aria-label="龟画"
      focusable="false"
      className={className}
      style={{ overflow: "visible" }}
    >
      <defs>
        <linearGradient id={`${uid}-shell`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#8285f7" />
          <stop offset="52%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#4a41d6" />
        </linearGradient>
        <linearGradient id={`${uid}-nib`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#dfe3fb" />
        </linearGradient>
      </defs>

      {/* 龟头（向左探出） */}
      <circle cx="8.6" cy="30.5" r="4.7" fill="#4954a6" />
      <circle cx="7.6" cy="29.4" r="1" fill="#0f1430" opacity="0.75" />

      {/* 龟壳 */}
      <path d="M7 36 C7 22.5 15.5 13 24 13 C32.5 13 41 22.5 41 36 Z" fill={`url(#${uid}-shell)`} />
      {/* 壳沿 */}
      <path d="M7 36 H41" stroke="#f7fafc" strokeOpacity="0.55" strokeWidth="1.8" strokeLinecap="round" />
      {/* 壳甲纹路 */}
      <g stroke="#f7fafc" strokeOpacity="0.4" strokeWidth="1.2" strokeLinecap="round" fill="none">
        <path d="M24 13 V36" />
        <path d="M24 13 C18.5 20 16.5 28 16 36" />
        <path d="M24 13 C29.5 20 31.5 28 32 36" />
      </g>

      {/* 钢笔尖 */}
      <path
        d="M24 3 L31 13 L28 22 L24 24.5 L20 22 L17 13 Z"
        fill={`url(#${uid}-nib)`}
        stroke="#4f46e5"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <line x1="24" y1="11" x2="24" y2="19.5" stroke="#4f46e5" strokeWidth="1" strokeLinecap="round" />
      <circle cx="24" cy="20.8" r="1.5" fill="#ec4899" />
    </svg>
  );
}
