import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Check, Info, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/cn";

type ToastTone = "info" | "success" | "error";

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_BAR: Record<ToastTone, string> = {
  info: "bg-indigo",
  success: "bg-trust",
  error: "bg-heart",
};

const TONE_ICON: Record<ToastTone, ReactNode> = {
  info: <Info size={16} className="text-indigo-300" />,
  success: <Check size={16} className="text-emerald-300" />,
  error: <AlertTriangle size={16} className="text-pink-300" />,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const remove = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message: string, tone: ToastTone = "info") => {
    seq.current += 1;
    const id = seq.current;
    setItems((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex flex-col items-center gap-2 px-4"
        aria-live="polite"
        aria-atomic="false"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex w-full max-w-sm items-start gap-3 overflow-hidden rounded-btn border border-indigo/25 bg-[rgba(26,32,44,0.95)] px-4 py-3 shadow-card backdrop-blur-md animate-fade-up"
            onClick={() => remove(t.id)}
            role="status"
          >
            <span className={cn("absolute left-0 top-0 h-full w-[3px]", TONE_BAR[t.tone])} />
            <span className="mt-0.5 shrink-0">{TONE_ICON[t.tone]}</span>
            <span className="text-[14px] leading-snug text-mist/95">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // Fallback so components outside the provider don't crash.
    return { toast: () => undefined };
  }
  return ctx;
}

// Keep a hook referenced to satisfy lint in some setups.
export function useToastEffect(message: string | null, tone: ToastTone = "info") {
  const { toast } = useToast();
  useEffect(() => {
    if (message) toast(message, tone);
  }, [message, tone, toast]);
}
