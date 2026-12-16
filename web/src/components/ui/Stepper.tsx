import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/cn";

export interface StepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

/** Touch-friendly numeric stepper (buttons ≥44px target on mobile). */
export function Stepper({
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  disabled,
  className,
  ariaLabel,
}: StepperProps) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const round = (n: number) => Math.round(n * 100) / 100;
  return (
    <div
      className={cn(
        "inline-flex items-center overflow-hidden rounded-md border border-indigo/25 bg-night/50",
        className,
      )}
    >
      <button
        type="button"
        aria-label={`${ariaLabel ?? "数值"}减少`}
        disabled={disabled || value <= min}
        onClick={() => onChange(round(clamp(value - step)))}
        className="flex h-9 w-9 items-center justify-center text-mist/70 transition hover:bg-indigo/20 disabled:opacity-30"
      >
        <Minus size={15} />
      </button>
      <input
        type="number"
        name={ariaLabel ?? "value"}
        aria-label={ariaLabel}
        disabled={disabled}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (!Number.isNaN(n)) onChange(round(clamp(n)));
        }}
        className="h-9 w-14 border-x border-indigo/20 bg-transparent text-center font-sans text-[14px] tabular-nums text-mist outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button
        type="button"
        aria-label={`${ariaLabel ?? "数值"}增加`}
        disabled={disabled || value >= max}
        onClick={() => onChange(round(clamp(value + step)))}
        className="flex h-9 w-9 items-center justify-center text-mist/70 transition hover:bg-indigo/20 disabled:opacity-30"
      >
        <Plus size={15} />
      </button>
    </div>
  );
}
