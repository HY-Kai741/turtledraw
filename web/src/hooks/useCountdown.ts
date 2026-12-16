import { useEffect, useState } from "react";

/**
 * Counts down to a server-provided timestamp. Ticks at 250ms and uses the
 * caller's server-adjusted clock so client drift doesn't matter.
 */
export function useCountdown(endsAt: number | null, getNow: () => number): number {
  const [remaining, setRemaining] = useState<number>(() =>
    endsAt ? Math.max(0, endsAt - getNow()) : 0,
  );

  useEffect(() => {
    if (!endsAt) {
      setRemaining(0);
      return;
    }
    const tick = () => setRemaining(Math.max(0, endsAt - getNow()));
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [endsAt, getNow]);

  return remaining;
}
