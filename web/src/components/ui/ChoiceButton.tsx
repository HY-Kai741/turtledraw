import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface ChoiceButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "ghost" | "danger" | "default";
  icon?: ReactNode;
  description?: ReactNode;
  hint?: ReactNode;
}

/**
 * Branch choice button: night-slate glass, 700ms highlight sweep on hover,
 * lift 2px, active shift right 8px.
 */
export function ChoiceButton({
  variant = "default",
  icon,
  description,
  hint,
  className,
  children,
  type = "button",
  ...rest
}: ChoiceButtonProps) {
  const variantClass =
    variant === "primary"
      ? "primary"
      : variant === "ghost"
        ? "ghost"
        : variant === "danger"
          ? "danger"
          : "";
  return (
    <button type={type} className={cn("choice-btn", variantClass, className)} {...rest}>
      {icon && <span className="shrink-0 text-mist/90">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block leading-snug">{children}</span>
        {description && (
          <span className="mt-0.5 block text-[13px] font-normal leading-normal text-mist/60">
            {description}
          </span>
        )}
      </span>
      {hint && <span className="shrink-0 text-[13px] font-normal text-mist/50">{hint}</span>}
    </button>
  );
}
