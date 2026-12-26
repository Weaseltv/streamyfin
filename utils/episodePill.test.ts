import { expect, test } from "bun:test";
import { INLINE_TEXT_SCALE } from "@/constants/neon";
import {
  getEpisodePillColumnWidth,
  getEpisodePillLayout,
  measureEpisodeLabel,
} from "./episodePill";

// Shaped with HarfBuzz and the bundled Exo2-Medium.ttf, including kerning.
// The 4-heavy labels are the widest singles and ranges through episode 999.
// Eight points of padding and borders are unavailable to the text.
const labels = [
  ["EP 5", 12, 22.812],
  ["EP 18", 12, 28.512],
  ["EP 45", 12, 30.24],
  ["EP 444", 12, 38.628],
  ["EP 1-2", 11, 30.514],
  ["EP 9–10", 11, 38.533],
  ["EP 10–11", 11, 41.096],
  ["EP 20–21", 11, 45.012],
  ["EP 32–33", 11, 46.068],
  ["EP 44–46", 11, 48.18],
  ["EP 99–100", 9, 42.174],
  ["EP 444–446", 9, 50.562],
] as const;

test("ordinary, clipped and widest episode labels fit at the approved type sizes", () => {
  for (const [label, size, measured] of labels) {
    const layout = getEpisodePillLayout(label);
    expect(Math.round(layout.fontSize * INLINE_TEXT_SCALE), label).toBe(size);
    expect(layout.height, label).toBe(22);
    expect(layout.width - 8, label).toBeGreaterThanOrEqual(measured);
  }
  // A character-count estimate clipped the wider second pair on device.
  expect(measureEpisodeLabel("EP 20–21", 11)).toBeGreaterThan(
    measureEpisodeLabel("EP 10–11", 11),
  );
});

test("the column widens for the widest label in a mixed season", () => {
  expect(getEpisodePillColumnWidth([])).toBe(52);
  expect(getEpisodePillColumnWidth(["EP 444", "EP 1–2"])).toBe(52);
  expect(getEpisodePillColumnWidth(["EP 1", "EP 44–46", "EP 47"])).toBe(60);
  expect(getEpisodePillColumnWidth(labels.map(([label]) => label))).toBe(62);
});
