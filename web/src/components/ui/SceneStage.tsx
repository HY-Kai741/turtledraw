import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { SceneBackdrop } from "@/art/SceneBackdrop";
import type { SceneVariant } from "@/art/SceneBackdrop";

export interface SceneStageProps {
  variant?: SceneVariant;
  dim?: boolean;
  children: ReactNode;
  className?: string;
  /** Constrain inner content to the 1120px page width. Defaults true. */
  contained?: boolean;
}

/**
 * Full-viewport stage that hosts the SceneBackdrop and centers content.
 * Content flows in normal document order so nothing overlaps the canvas center.
 */
export function SceneStage({
  variant = "harbor",
  dim,
  children,
  className,
  contained = true,
}: SceneStageProps) {
  return (
    <div className={cn("relative min-h-[100dvh] w-full overflow-x-hidden", className)}>
      <SceneBackdrop variant={variant} dim={dim} />
      <div className="relative z-10 flex min-h-[100dvh] flex-col">
        <div className={cn("mx-auto w-full flex-1", contained && "max-w-[1120px] px-4 sm:px-6")}>
          {children}
        </div>
      </div>
    </div>
  );
}
