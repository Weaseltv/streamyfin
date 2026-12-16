// JS Date getters use the device's local time, including the year boundary.
export const isChristmas = (now: Date) => now.getMonth() === 11;

export function untilCalendarCheck(now: Date) {
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  // Recheck the timezone even if the app stays in the foreground during travel.
  return Math.min(60 * 60 * 1000, midnight.getTime() - now.getTime());
}

// Native playback is presented over the current route. The fallback player
// has its own route, including while paused or showing controls.
export function canShowSnow(
  segments: readonly string[],
  nativePlayerActive: boolean,
) {
  return !nativePlayerActive && !segments.includes("player");
}
