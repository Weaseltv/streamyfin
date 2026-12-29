import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import {
  DEFAULT_SNOWFALL_PAUSE_TIMEOUT_MS,
  isSnowfallPausedForTransition,
  pauseSnowfallForTransition,
  resumeSnowfallAfterTransition,
  subscribeSnowfallTransition,
} from "./snowfallTransition";

let events: boolean[];
let unsubscribe: () => void;
beforeEach(() => {
  jest.useFakeTimers();
  events = [];
  unsubscribe = subscribeSnowfallTransition((next) => events.push(next));
});
afterEach(() => {
  unsubscribe();
  resumeSnowfallAfterTransition();
  jest.useRealTimers();
});

test("ending a transition cancels the safety timer and only notifies once", () => {
  pauseSnowfallForTransition();
  expect(isSnowfallPausedForTransition()).toBe(true);
  resumeSnowfallAfterTransition();
  resumeSnowfallAfterTransition();
  expect(isSnowfallPausedForTransition()).toBe(false);
  expect(jest.getTimerCount()).toBe(0);
  expect(events).toEqual([true, false]);

  unsubscribe();
  pauseSnowfallForTransition();
  resumeSnowfallAfterTransition();
  expect(events).toEqual([true, false]);
});

test("a second pause extends the deadline without a duplicate notification", () => {
  pauseSnowfallForTransition(30);
  jest.advanceTimersByTime(15);
  pauseSnowfallForTransition();
  jest.advanceTimersByTime(DEFAULT_SNOWFALL_PAUSE_TIMEOUT_MS - 1);
  expect(isSnowfallPausedForTransition()).toBe(true);
  expect(events).toEqual([true]);
  jest.advanceTimersByTime(1);
  expect(isSnowfallPausedForTransition()).toBe(false);
  expect(events).toEqual([true, false]);
});
