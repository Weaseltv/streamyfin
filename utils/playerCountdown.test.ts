import { afterEach, expect, test } from "bun:test";
import {
  closePlayer,
  episode,
  fromVideo,
  openPlayer,
  pass,
  route,
  server,
  shown,
  tap,
  watchUntil,
} from "./testing/player";

const LENGTH = 1800;
const next = episode(2);
const playing = () => Number(route.params.itemId);
/** Plays the first episode, up to a moment. */
async function watch(second: number, first = episode(1)) {
  server.episodes = [first, next];
  await openPlayer(first);
  await watchUntil(second);
}
afterEach(closePlayer);

test("the next episode starts by itself at the end", async () => {
  await watch(LENGTH - 9);
  await pass(8);
  expect(playing()).toBe(1);
  await pass(3);
  expect(playing()).toBe(2);
  expect(route.changes).toBe(1);
});

test("an episode of unknown length is not skipped", async () => {
  await watch(60, episode(1, { RunTimeTicks: null }));
  await pass(15);
  expect(playing()).toBe(1);
});

test.each([
  ["paused", { isPaused: true }, { isPlaying: true }],
  ["waiting for the server", { isLoading: true }, { isLoading: false }],
])("while %s the next episode waits too", async (_, stop, go) => {
  await watch(LENGTH - 9);
  await pass(4);
  await fromVideo("onPlaybackStateChange", stop);
  await pass(60);
  expect(playing()).toBe(1);
  await fromVideo("onPlaybackStateChange", go);
  await pass(4);
  expect(playing()).toBe(1);
  await pass(3);
  expect(playing()).toBe(2);
});

test("a held slider keeps the episode", async () => {
  await watch(LENGTH - 9);
  await tap(shown.bar.handleSliderStart);
  await pass(60);
  expect(playing()).toBe(1);
});

test("a video that ends before the countdown still moves on", async () => {
  await watch(LENGTH - 9);
  await pass(5);
  // The player pauses itself on the last picture.
  await watchUntil(LENGTH);
  await fromVideo("onPlaybackStateChange", { isPaused: true });
  await pass(6);
  expect(playing()).toBe(2);
});
