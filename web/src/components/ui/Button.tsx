import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "primary" | "ghost" | "danger";
  size?: "sm" | "md";
}

/** Compact inline action button (nav, toolbar, dialogs). */
export function Button({
  variant = "default",
  size = "md",
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "btn",
        variant === "primary" && "btn-primary",
        variant === "danger" && "!border-heart/40 !text-pink-200 hover:!bg-heart/15",
        variant === "ghost" && "!bg-transparent",
        size === "sm" && "btn-sm",
        className,
      )}
      {...rest}
    />
  );
}
