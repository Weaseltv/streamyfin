import { expect, test } from "bun:test";
import { createNavTiming } from "./navTimingCore";

const setup = () => {
  let clock = 0;
  const lines: string[] = [];
  const timing = createNavTiming({
    now: () => clock,
    emit: (line) => lines.push(line),
  });
  return {
    timing,
    lines,
    advance: (ms: number) => {
      clock += ms;
    },
  };
};

test("reports one line with both stages once the page is full", () => {
  const { timing, lines, advance } = setup();
  timing.tap("series", "a");
  advance(120);
  timing.stage("series", "a", "content");
  expect(lines).toEqual([]);
  advance(300);
  timing.stage("series", "a", "full");
  expect(lines).toEqual(["nav-timing series content=120ms full=420ms"]);
});

test("ignores a page that was not opened by the last tap", () => {
  const { timing, lines, advance } = setup();
  timing.stage("item", "a", "full");
  timing.tap("item", "a");
  advance(50);
  timing.stage("item", "b", "full");
  timing.stage("series", "a", "full");
  expect(lines).toEqual([]);
});

test("reports each stage once and nothing after the page is done", () => {
  const { timing, lines, advance } = setup();
  timing.tap("collection", "a");
  advance(10);
  timing.stage("collection", "a", "content");
  advance(10);
  timing.stage("collection", "a", "content");
  timing.stage("collection", "a", "full");
  advance(10);
  timing.stage("collection", "a", "full");
  expect(lines).toEqual(["nav-timing collection content=10ms full=20ms"]);
});

test("a page left early reports what it reached when the next tap comes", () => {
  const { timing, lines, advance } = setup();
  timing.tap("series", "a");
  advance(90);
  timing.stage("series", "a", "content");
  advance(400);
  timing.tap("item", "b");
  expect(lines).toEqual(["nav-timing series content=90ms"]);
  timing.tap("item", "c");
  expect(lines).toEqual(["nav-timing series content=90ms"]);
});

test("a double tap on one card is timed from the first tap", () => {
  const { timing, lines, advance } = setup();
  timing.tap("item", "a");
  advance(150);
  timing.tap("item", "a");
  advance(100);
  timing.stage("item", "a", "full");
  expect(lines).toEqual(["nav-timing item content=250ms full=250ms"]);
});

test("a stage that arrives long after the tap is dropped", () => {
  const { timing, lines, advance } = setup();
  timing.tap("library", "a");
  advance(40_000);
  timing.stage("library", "a", "full");
  advance(10);
  timing.stage("library", "a", "full");
  expect(lines).toEqual([]);
});

test("tapAt anchors timing to an earlier timestamp such as module load", () => {
  const { timing, lines, advance } = setup();
  const appStartMs = 15;
  advance(60); // clock is now 60
  timing.tapAt("home-cold", "cold", appStartMs);
  advance(40); // clock is now 100 -> 85ms since appStartMs
  timing.stage("home-cold", "cold", "content");
  advance(150); // clock is now 250 -> 235ms since appStartMs
  timing.stage("home-cold", "cold", "full");
  expect(lines).toEqual(["nav-timing home-cold content=85ms full=235ms"]);
});

test("tapAt deduplicates repeated taps and clamps future timestamps to zero", () => {
  const { timing, lines, advance } = setup();
  advance(100);
  timing.tapAt("home-cold", "cold", 50);
  // Repeated tapAt within 1s keeps the original start timestamp
  advance(20);
  timing.tapAt("home-cold", "cold", 90);
  advance(30); // clock = 150 -> 100ms from 50
  timing.stage("home-cold", "cold", "content");
  // Leaving early reports partial progress when the next tap arrives
  timing.tap("home-switch", "u2");
  expect(lines).toEqual(["nav-timing home-cold content=100ms"]);

  // Future timestamp clamps safely to 0ms rather than emitting negative values
  timing.tapAt("profile-pin", "u2", 500);
  timing.stage("profile-pin", "u2", "full");
  expect(lines).toEqual([
    "nav-timing home-cold content=100ms",
    "nav-timing profile-pin content=0ms full=0ms",
  ]);
});
