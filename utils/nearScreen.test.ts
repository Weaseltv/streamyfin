import { expect, test } from "bun:test";
import { isNearScreen } from "./nearScreen";

test("preloads up to 30% below the viewport and follows scrolling", () => {
  expect(isNearScreen(1040, 0, 800)).toBe(true);
  expect(isNearScreen(1041, 0, 800)).toBe(false);
  expect(isNearScreen(1041, 1, 800)).toBe(true);
  expect(isNearScreen(1041, 0, 1200)).toBe(true);
});

test("already passed and unmeasured sections need no further scrolling", () => {
  expect(isNearScreen(500, 4000, 800)).toBe(true);
  expect(isNearScreen(Number.NEGATIVE_INFINITY, 0, 800)).toBe(true);
});
