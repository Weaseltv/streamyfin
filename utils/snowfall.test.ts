import { expect, test } from "bun:test";
import { snowField, snowPose } from "./snowfall";

test("phone snow keeps the approved density and stable layers of flecks and crystals", () => {
  const flakes = snowField(390, 844);
  expect(flakes).toEqual(snowField(390, 844));
  expect(flakes).toHaveLength(34);
  expect(new Set(flakes.map((f) => f.texture)).size).toBe(6);
  expect(snowField(1024, 1366)).toHaveLength(82);
  expect(flakes.some((f) => f.spin < 0)).toBe(true);
  expect(flakes.some((f) => f.spin > 0)).toBe(true);
  for (const [i, f] of flakes.entries()) {
    expect(Math.floor(f.start * flakes.length)).toBe(i);
    const pose = snowPose(f, 30, 844);
    expect(pose.opacity).toBeGreaterThan(0);
    expect(pose.opacity).toBeLessThan(1);
    const wrap = ((1 - f.start) * (844 + 2 * f.size)) / f.speed;
    expect(snowPose(f, wrap - 0.0001, 844).y).toBeGreaterThan(844 + f.size / 2);
    expect(snowPose(f, wrap + 0.0001, 844).y).toBeLessThan(-f.size / 2);
  }
});
