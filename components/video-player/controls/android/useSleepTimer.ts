import { useCallback, useEffect, useMemo, useState } from "react";
import useRouter from "@/hooks/useAppRouter";
import { useHaptic } from "@/hooks/useHaptic";

export interface SleepTimer {
  timer: { minutes: number; endsAt: number } | null;
  set: (minutes: number) => void;
  cancel: () => void;
}

/**
 * Android phone sleep timer (the iPhone's): survives episode switches and
 * closes the player when it runs out, so the phone can sleep. It belongs to
 * the player page: the controls go away between episodes and in
 * picture-in-picture.
 */
export function useSleepTimer(): SleepTimer {
  const router = useRouter();
  const lightHapticFeedback = useHaptic("light");
  const [timer, setTimer] = useState<SleepTimer["timer"]>(null);
  const set = useCallback(
    (minutes: number) => {
      lightHapticFeedback();
      setTimer({ minutes, endsAt: Date.now() + minutes * 60_000 });
    },
    [lightHapticFeedback],
  );
  const cancel = useCallback(() => {
    lightHapticFeedback();
    setTimer(null);
  }, [lightHapticFeedback]);
  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => {
      if (Date.now() >= timer.endsAt) {
        clearInterval(id);
        setTimer(null);
        router.back();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [timer, router]);
  return useMemo(() => ({ timer, set, cancel }), [timer, set, cancel]);
}
