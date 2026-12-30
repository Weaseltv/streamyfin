import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useRouter from "@/hooks/useAppRouter";
import { useHaptic } from "@/hooks/useHaptic";

export interface SleepTimer {
  timer: { minutes: number; endsAt: number } | null;
  set: (minutes: number) => void;
  cancel: () => void;
  /** Closes the player if the time is up. */
  check: () => void;
}

/**
 * Android phone sleep timer (the iPhone's): survives episode switches and
 * closes the player when it runs out, so the phone can sleep. It belongs to
 * the player page: the controls go away between episodes and in
 * picture-in-picture. Android also stops the app's own timers there, so the
 * page calls `check` whenever the video moves on.
 */
export function useSleepTimer(): SleepTimer {
  const router = useRouter();
  const lightHapticFeedback = useHaptic("light");
  const [timer, setTimer] = useState<SleepTimer["timer"]>(null);
  const endsAt = useRef(Number.POSITIVE_INFINITY);
  const start = useCallback((next: SleepTimer["timer"]) => {
    endsAt.current = next?.endsAt ?? Number.POSITIVE_INFINITY;
    setTimer(next);
  }, []);
  const set = useCallback(
    (minutes: number) => {
      lightHapticFeedback();
      start({ minutes, endsAt: Date.now() + minutes * 60_000 });
    },
    [lightHapticFeedback, start],
  );
  const cancel = useCallback(() => {
    lightHapticFeedback();
    start(null);
  }, [lightHapticFeedback, start]);
  const check = useCallback(() => {
    if (Date.now() < endsAt.current) return;
    start(null);
    router.back();
  }, [router, start]);
  useEffect(() => {
    if (!timer) return;
    const id = setInterval(check, 1000);
    return () => clearInterval(id);
  }, [timer, check]);
  return useMemo(
    () => ({ timer, set, cancel, check }),
    [timer, set, cancel, check],
  );
}
