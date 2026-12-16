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

export function isHomeRoot(segments: readonly string[]) {
  return (
    segments[0] === "(auth)" &&
    segments[1] === "(tabs)" &&
    segments[2] === "(home)" &&
    (segments.length === 3 ||
      (segments.length === 4 && segments[3] === "index"))
  );
}
