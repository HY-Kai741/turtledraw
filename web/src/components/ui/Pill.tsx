import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface PillProps {
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
  tone?: "default" | "indigo" | "trust" | "heart" | "magenta";
  mono?: boolean;
}

const TONES: Record<NonNullable<PillProps["tone"]>, string> = {
  default: "",
  indigo: "!border-indigo/40 !text-indigo-200",
  trust: "!border-trust/40 !text-emerald-200",
  heart: "!border-heart/40 !text-pink-200",
  magenta: "!border-magenta/40 !text-fuchsia-200",
};

export function Pill({ children, icon, className, tone = "default", mono }: PillProps) {
  return (
    <span className={cn("pill", TONES[tone], mono && "font-mono tracking-[0.12em]", className)}>
      {icon}
      {children}
    </span>
  );
}

export interface StatPillProps {
  label: ReactNode;
  value: ReactNode;
  className?: string;
  tone?: PillProps["tone"];
}

/** Numeric stat pill: label + emphasized value (Inter). */
export function StatPill({ label, value, className, tone }: StatPillProps) {
  return (
    <span className={cn("pill gap-2", tone ? TONES[tone] : "", className)}>
      <span className="text-mist/55">{label}</span>
      <span className="font-sans text-[15px] font-bold tabular-nums text-mist">{value}</span>
    </span>
  );
}
