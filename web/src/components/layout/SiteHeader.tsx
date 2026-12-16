import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Brand } from "@/components/Brand";
import { cn } from "@/lib/cn";

export interface SiteHeaderProps {
  right?: ReactNode;
  onHelp?: () => void;
  className?: string;
  sticky?: boolean;
}

const LINKS = [
  { to: "/daily", label: "每日一题" },
  { to: "/gallery", label: "作品墙" },
];

/** Top navigation bar with logo, page links, and optional right content. */
export function SiteHeader({ right, onHelp, className, sticky }: SiteHeaderProps) {
  const location = useLocation();
  return (
    <header
      className={cn(
        "z-30 flex items-center gap-3 py-4",
        sticky && "sticky top-0 bg-gradient-to-b from-night/70 to-transparent backdrop-blur-sm",
        className,
      )}
    >
      <Brand size={34} />
      <nav className="ml-auto flex items-center gap-1">
        {LINKS.map((link) => {
          const active = location.pathname === link.to;
          return (
            <Link
              key={link.to}
              to={link.to}
              className={cn(
                "rounded-md px-2.5 py-1.5 font-sans text-[13px] transition hover:text-mist",
                active ? "bg-indigo/20 text-mist" : "text-mist/60",
              )}
            >
              {link.label}
            </Link>
          );
        })}
        {onHelp && (
          <button
            type="button"
            onClick={onHelp}
            className="rounded-md px-2.5 py-1.5 font-sans text-[13px] text-mist/60 transition hover:text-mist"
          >
            玩法
          </button>
        )}
        {right}
      </nav>
    </header>
  );
}
