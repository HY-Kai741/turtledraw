import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface NameplateProps {
  children: ReactNode;
  className?: string;
  /** Optional leading accent dot. */
  accent?: boolean;
}

/** Character nameplate: gradient indigo tag with only three rounded corners. */
export function Nameplate({ children, className, accent }: NameplateProps) {
  return (
    <span className={cn("nameplate", className)}>
      {accent && (
        <span
          aria-hidden
          className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-white/80 align-middle"
        />
      )}
      {children}
    </span>
  );
}
