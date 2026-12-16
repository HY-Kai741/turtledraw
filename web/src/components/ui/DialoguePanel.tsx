import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Nameplate } from "./Nameplate";

export interface DialoguePanelProps {
  /** Optional nameplate text shown on the top-left tab. */
  name?: ReactNode;
  children: ReactNode;
  /** Buttons / options rendered below the narration. */
  actions?: ReactNode;
  /** Tighter padding for in-HUD use. */
  compact?: boolean;
  className?: string;
  /** Hide the L-shaped corner accent. */
  noCorners?: boolean;
}

/**
 * Core visual-novel dialogue panel: 85% night slate, 20px blur, 12px radius,
 * 1px indigo border, corner L-lines, hover lift.
 */
export function DialoguePanel({
  name,
  children,
  actions,
  compact,
  className,
  noCorners,
}: DialoguePanelProps) {
  return (
    <section
      className={cn(
        "dialogue-panel",
        !noCorners && "l-corners",
        compact ? "px-5 py-4 pt-5" : "px-8 py-8 pt-10",
        className,
      )}
    >
      {name !== undefined && name !== null && (
        <div className="absolute -top-4 left-6 z-10">
          <Nameplate>{name}</Nameplate>
        </div>
      )}
      <div className="font-serif text-[16px] leading-[1.8] text-mist/95">{children}</div>
      {actions && <div className="mt-6 flex flex-col gap-2">{actions}</div>}
    </section>
  );
}
