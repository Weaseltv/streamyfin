import { afterEach, expect, test } from "bun:test";
import { createStore } from "jotai";
import {
  DEFAULT_SNOWFALL_PAUSE_TIMEOUT_MS,
  isPlayerRouteAtom,
  isSnowfallPausedForTransition,
  pauseSnowfallForTransition,
  resumeSnowfallAfterTransition,
  subscribeSnowfallTransition,
} from "./snowfallTransition";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  resumeSnowfallAfterTransition();
});

test("starts unpaused, pauses on transition, and resumes immediately when ended", () => {
  const events: boolean[] = [];
  const unsubscribe = subscribeSnowfallTransition((next) => events.push(next));

  expect(isSnowfallPausedForTransition()).toBe(false);
  expect(DEFAULT_SNOWFALL_PAUSE_TIMEOUT_MS).toBe(600);

  pauseSnowfallForTransition(500);
  expect(isSnowfallPausedForTransition()).toBe(true);
  expect(events).toEqual([true]);

  // Repeated pause while already paused refreshes timer without duplicate notifications
  pauseSnowfallForTransition(500);
  expect(isSnowfallPausedForTransition()).toBe(true);
  expect(events).toEqual([true]);

  resumeSnowfallAfterTransition();
  expect(isSnowfallPausedForTransition()).toBe(false);
  expect(events).toEqual([true, false]);

  // Repeated resume when already running is a no-op
  resumeSnowfallAfterTransition();
  expect(events).toEqual([true, false]);

  unsubscribe();
  pauseSnowfallForTransition(500);
  resumeSnowfallAfterTransition();
  expect(events).toEqual([true, false]);
});

test("auto-resumes via safety timer if transitionEnd never fires", async () => {
  const events: boolean[] = [];
  const unsubscribe = subscribeSnowfallTransition((next) => events.push(next));

  pauseSnowfallForTransition(25);
  expect(isSnowfallPausedForTransition()).toBe(true);

  await sleep(60);
  expect(isSnowfallPausedForTransition()).toBe(false);
  expect(events).toEqual([true, false]);

  unsubscribe();
});

test("re-pausing extends the safety timer so an earlier timer does not cut short a second transition", async () => {
  const events: boolean[] = [];
  const unsubscribe = subscribeSnowfallTransition((next) => events.push(next));

  pauseSnowfallForTransition(30);
  await sleep(15);
  // Second transition starts before first timer expires
  pauseSnowfallForTransition(55);
  await sleep(25);
  // 40ms after first pause: first 30ms timer would have fired if not cleared
  expect(isSnowfallPausedForTransition()).toBe(true);
  expect(events).toEqual([true]);

  await sleep(55);
  expect(isSnowfallPausedForTransition()).toBe(false);
  expect(events).toEqual([true, false]);

  unsubscribe();
});

test("immediate resume cancels any pending safety timer", async () => {
  const events: boolean[] = [];
  const unsubscribe = subscribeSnowfallTransition((next) => events.push(next));

  pauseSnowfallForTransition(30);
  resumeSnowfallAfterTransition();
  expect(isSnowfallPausedForTransition()).toBe(false);
  expect(events).toEqual([true, false]);

  await sleep(50);
  expect(isSnowfallPausedForTransition()).toBe(false);
  expect(events).toEqual([true, false]);

  unsubscribe();
});

test("isPlayerRouteAtom defaults to false and updates cleanly in a Jotai store", () => {
  const store = createStore();
  expect(store.get(isPlayerRouteAtom)).toBe(false);
  store.set(isPlayerRouteAtom, true);
  expect(store.get(isPlayerRouteAtom)).toBe(true);
});
