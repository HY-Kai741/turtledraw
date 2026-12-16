import { Link } from "react-router-dom";
import { LogoMark } from "@/art/LogoMark";
import { cn } from "@/lib/cn";

export interface BrandProps {
  className?: string;
  size?: number;
  subtitle?: boolean;
  to?: string;
  onClick?: () => void;
}

/** Logo + wordmark used across the app. */
export function Brand({ className, size = 36, subtitle = true, to = "/", onClick }: BrandProps) {
  const content = (
    <span className={cn("flex items-center gap-3", className)}>
      <LogoMark size={size} />
      <span className="flex flex-col leading-none">
        <span className="font-serif text-[22px] font-medium tracking-wide text-mist">龟画</span>
        {subtitle && (
          <span className="mt-1 font-sans text-[10px] font-bold uppercase tracking-[0.22em] text-mist/45">
            TURTLE DRAW
          </span>
        )}
      </span>
    </span>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="transition hover:opacity-85">
        {content}
      </button>
    );
  }
  return (
    <Link to={to} className="transition hover:opacity-85" aria-label="返回首页">
      {content}
    </Link>
  );
}
