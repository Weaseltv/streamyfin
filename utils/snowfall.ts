/** Cap mobile snowflake count to keep Reanimated worklet & GPU cost bounded. */
export const MAX_MOBILE_SNOWFLAKES = 22;

// A stable field for a given viewport. Depth links shape, speed, and size,
// with more soft flecks in the distance than nearby branching crystals.
export function snowField(
  width: number,
  height: number,
  maxCount = MAX_MOBILE_SNOWFLAKES,
) {
  let seed = 1225;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const count = Math.max(
    Math.min(16, maxCount),
    Math.min(maxCount, Math.round((width * height) / 9600)),
  );
  return Array.from({ length: count }, (_, index) => {
    const depth = random() ** 2;
    return {
      texture: (depth > 0.48 ? 3 : 0) + Math.floor(random() * 3),
      x: random() * width,
      start: (index + random()) / count,
      size: 3.2 + 7.5 * depth + random(),
      speed: 17 + 35 * depth + 10 * random(),
      sway: 4 + 12 * depth + 6 * random(),
      frequency: 0.55 + random() * 0.85,
      phase: random() * 2 * Math.PI,
      spin: random() * 52 - 26,
      opacity: 0.6 + 0.24 * depth + 0.12 * random(),
    };
  });
}

export type Snowflake = ReturnType<typeof snowField>[number];

/** Shared per-frame wind offset; hoist once per frame instead of per flake. */
export function snowBreeze(seconds: number) {
  "worklet";
  return Math.sin(seconds * 0.38) * 16 + Math.sin(seconds * 0.17) * 23;
}

export function snowPose(
  flake: Snowflake,
  seconds: number,
  height: number,
  breeze?: number,
) {
  "worklet";
  const phase = seconds * flake.frequency + flake.phase;
  const drift = Math.sin(phase);
  const flutter = Math.sin(phase * 1.7);
  const effectiveBreeze = breeze ?? snowBreeze(seconds);
  const travel = height + 2 * flake.size;
  return {
    x: flake.x + effectiveBreeze + flake.sway * drift,
    y:
      ((flake.start * travel + seconds * flake.speed) % travel) -
      flake.size +
      flutter * flake.size * 0.25,
    angle:
      ((seconds * flake.spin + (flake.phase * 180) / Math.PI) % 360) +
      drift * 20,
    scale: 0.82 + 0.18 * flutter,
    opacity: flake.opacity * (0.88 + 0.12 * flutter),
  };
}
