import { atom } from "jotai";

/**
 * Lightweight pub/sub signal used to pause `ChristmasSnowfall`'s frame loop
 * during push/pop page transitions so Reanimated worklets do not contend with
 * route animations, plus a Jotai atom for the fallback player route so
 * `ChristmasSnowfall` never has to subscribe to `useSegments()`.
 */

export const DEFAULT_SNOWFALL_PAUSE_TIMEOUT_MS = 600;

export type SnowfallTransitionListener = (paused: boolean) => void;

/** True while the fallback `/player` route is active; hides snowfall without `useSegments()`. */
export const isPlayerRouteAtom = atom(false);

let paused = false;
let resumeTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<SnowfallTransitionListener>();

function notify(nextPaused: boolean): void {
  for (const listener of listeners) {
    listener(nextPaused);
  }
}

/**
 * Pause snowfall for an active push/pop transition. Always arms (or resets) a
 * safety auto-resume timer (`timeoutMs`, default 600 ms) so snowfall can never
 * remain stuck paused if a gesture cancels or `transitionEnd` never fires.
 */
export function pauseSnowfallForTransition(
  timeoutMs = DEFAULT_SNOWFALL_PAUSE_TIMEOUT_MS,
): void {
  if (resumeTimer !== null) {
    clearTimeout(resumeTimer);
    resumeTimer = null;
  }
  const safeTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_SNOWFALL_PAUSE_TIMEOUT_MS;
  const changed = !paused;
  paused = true;
  resumeTimer = setTimeout(() => {
    resumeTimer = null;
    if (!paused) return;
    paused = false;
    notify(false);
  }, safeTimeout);
  if (changed) notify(true);
}

/** Clear the safety timer and resume snowfall immediately (e.g. on `transitionEnd`). */
export function resumeSnowfallAfterTransition(): void {
  if (resumeTimer !== null) {
    clearTimeout(resumeTimer);
    resumeTimer = null;
  }
  if (!paused) return;
  paused = false;
  notify(false);
}

/** Whether snowfall is currently paused for an in-flight route transition. */
export function isSnowfallPausedForTransition(): boolean {
  return paused;
}

/** Subscribe to transition pause/resume changes. Returns an unsubscribe function. */
export function subscribeSnowfallTransition(
  listener: SnowfallTransitionListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
