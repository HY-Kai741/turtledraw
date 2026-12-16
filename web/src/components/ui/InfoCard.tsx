import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface InfoCardProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Lighter "mist" variant (for paper-adjacent contexts). */
  tone?: "dark" | "mist";
  interactive?: boolean;
  onClick?: () => void;
}

/** Glass information card (dark) or mist save-slot-like card. */
export function InfoCard({
  title,
  subtitle,
  icon,
  children,
  footer,
  className,
  tone = "dark",
  interactive,
  onClick,
}: InfoCardProps) {
  const Wrapper = onClick ? "button" : "div";
  return (
    <Wrapper
      onClick={onClick}
      type={onClick ? "button" : undefined}
      className={cn(
        "relative block w-full overflow-hidden rounded-card border p-4 text-left transition",
        tone === "dark"
          ? "border-indigo/20 bg-[rgba(26,32,44,0.72)] backdrop-blur-md"
          : "border-night/10 bg-mist/90 text-night",
        interactive &&
          "hover:-translate-y-1 hover:border-indigo/45 hover:bg-[rgba(26,32,44,0.82)] hover:shadow-card",
        className,
      )}
    >
      {(title || icon) && (
        <div className="flex items-start gap-3">
          {icon && <span className="mt-0.5 shrink-0 text-indigo-300">{icon}</span>}
          <div className="min-w-0 flex-1">
            {title && (
              <div
                className={cn(
                  "font-sans text-[15px] font-bold leading-snug",
                  tone === "dark" ? "text-mist" : "text-night",
                )}
              >
                {title}
              </div>
            )}
            {subtitle && (
              <div
                className={cn(
                  "mt-0.5 text-[12px]",
                  tone === "dark" ? "text-mist/55" : "text-night/60",
                )}
              >
                {subtitle}
              </div>
            )}
          </div>
        </div>
      )}
      {children && <div className="mt-3">{children}</div>}
      {footer && <div className="mt-3 border-t border-indigo/15 pt-3">{footer}</div>}
    </Wrapper>
  );
}

export interface SlotCardProps {
  thumbnail?: ReactNode;
  title?: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  badge?: ReactNode;
  right?: ReactNode;
  emptyLabel?: string;
  isEmpty?: boolean;
  onClick?: () => void;
  className?: string;
  selected?: boolean;
}

/** Save-slot style card: left thumbnail, right title + subtitle. */
export function SlotCard({
  thumbnail,
  title,
  subtitle,
  meta,
  badge,
  right,
  emptyLabel = "空",
  isEmpty,
  onClick,
  className,
  selected,
}: SlotCardProps) {
  const Wrapper = onClick ? "button" : "div";
  if (isEmpty) {
    return (
      <div
        className={cn(
          "flex min-h-[88px] items-center justify-center rounded-card border border-dashed border-indigo/25 bg-[rgba(26,32,44,0.35)] px-4 py-4 text-center",
          className,
        )}
      >
        <span className="font-sans text-[13px] tracking-wide text-mist/40">{emptyLabel}</span>
      </div>
    );
  }
  return (
    <Wrapper
      onClick={onClick}
      type={onClick ? "button" : undefined}
      className={cn(
        "group flex w-full items-center gap-3 rounded-card border border-indigo/20 bg-[rgba(26,32,44,0.72)] p-4 text-left transition",
        onClick && "hover:-translate-y-0.5 hover:border-indigo/45 hover:bg-[rgba(26,32,44,0.85)] hover:shadow-card",
        selected && "border-indigo/60 bg-indigo/10",
        className,
      )}
    >
      {thumbnail && (
        <div className="relative h-14 w-[25%] max-w-[104px] shrink-0 overflow-hidden rounded-md border border-indigo/20 bg-night/60 transition group-hover:scale-[1.03]">
          {thumbnail}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-sans text-[15px] font-bold text-mist">{title}</span>
          {badge}
        </div>
        {subtitle && <div className="mt-0.5 truncate text-[12px] text-mist/55">{subtitle}</div>}
        {meta && <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-mist/45">{meta}</div>}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </Wrapper>
  );
}
