import { expect, test } from "bun:test";
import {
  MAX_MOBILE_SNOWFLAKES,
  snowBreeze,
  snowField,
  snowPose,
} from "./snowfall";

test("phone snow caps density at mobile budget with stable layers of flecks and crystals", () => {
  const flakes = snowField(390, 844);
  expect(flakes).toEqual(snowField(390, 844));
  expect(flakes).toHaveLength(MAX_MOBILE_SNOWFLAKES);
  expect(flakes.length).toBeLessThanOrEqual(22);
  expect(new Set(flakes.map((f) => f.texture)).size).toBe(6);
  expect(snowField(1024, 1366)).toHaveLength(MAX_MOBILE_SNOWFLAKES);
  expect(flakes.some((f) => f.spin < 0)).toBe(true);
  expect(flakes.some((f) => f.spin > 0)).toBe(true);
  const breezeAt30 = snowBreeze(30);
  for (const [i, f] of flakes.entries()) {
    expect(Math.floor(f.start * flakes.length)).toBe(i);
    const pose = snowPose(f, 30, 844);
    expect(snowPose(f, 30, 844, breezeAt30)).toEqual(pose);
    expect(pose.opacity).toBeGreaterThan(0);
    expect(pose.opacity).toBeLessThan(1);
    const wrap = ((1 - f.start) * (844 + 2 * f.size)) / f.speed;
    expect(snowPose(f, wrap - 0.0001, 844).y).toBeGreaterThan(844 + f.size / 2);
    expect(snowPose(f, wrap + 0.0001, 844).y).toBeLessThan(-f.size / 2);
  }
});
