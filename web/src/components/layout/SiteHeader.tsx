import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { LogIn } from "lucide-react";
import { Brand } from "@/components/Brand";
import { useAuthStore } from "@/store/auth";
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

/** First visible character of a username, used as the avatar glyph. */
function initialOf(name: string): string {
  const trimmed = name.trim();
  return trimmed ? Array.from(trimmed)[0].toUpperCase() : "?";
}

/** Top navigation bar with logo, page links, auth entry, and optional right content. */
export function SiteHeader({ right, onHelp, className, sticky }: SiteHeaderProps) {
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const status = useAuthStore((s) => s.status);
  const from = location.pathname + location.search;

  return (
    <header
      className={cn(
        "z-30 flex flex-wrap items-center gap-x-3 gap-y-2 py-4",
        sticky && "sticky top-0 bg-gradient-to-b from-night/70 to-transparent backdrop-blur-sm",
        className,
      )}
    >
      <Brand size={34} />
      <nav className="ml-auto flex flex-wrap items-center justify-end gap-1">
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
        {status !== "loading" &&
          (user ? (
            <Link
              to="/account"
              aria-label={`账号：@${user.username}`}
              className="ml-1 flex max-w-[11rem] items-center gap-2 rounded-full border border-indigo/30 bg-night/50 py-1 pl-1 pr-3 transition hover:border-indigo/55 hover:bg-indigo/15"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo to-indigo-deep font-sans text-[13px] font-bold text-white">
                {initialOf(user.username)}
              </span>
              <span className="truncate font-sans text-[13px] text-mist">@{user.username}</span>
            </Link>
          ) : (
            <Link
              to="/login"
              state={{ from }}
              className="ml-1 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-indigo/30 bg-night/50 px-3 py-1.5 font-sans text-[13px] text-mist/80 transition hover:border-indigo/55 hover:text-mist"
            >
              <LogIn size={14} />
              登录 / 注册
            </Link>
          ))}
      </nav>
    </header>
  );
}
