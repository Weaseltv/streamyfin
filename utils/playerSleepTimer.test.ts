import { afterEach, expect, jest, test } from "bun:test";
import {
  closePlayer,
  episode,
  fromVideo,
  openPlayer,
  pass,
  route,
  server,
  shown,
  startVideo,
  tap,
  watchUntil,
} from "./testing/player";

afterEach(closePlayer);

test.each([
  [
    "another episode",
    async () => {
      await tap(shown.chrome.center.goToNextEpisode);
      await pass(1);
      expect(route.params.itemId).toBe(server.episodes[1].Id!);
      await startVideo();
    },
  ],
  [
    "picture-in-picture",
    () => fromVideo("onPictureInPictureChange", { isActive: true }),
  ],
])("the sleep timer goes on during %s", async (_, change) => {
  server.episodes = [episode(1), episode(2)];
  await openPlayer(server.episodes[0]);
  await tap(() => shown.menus.setSleepTimer(15));
  await pass(10 * 60);
  await change();
  await pass(4 * 60);
  expect(route.closed).toBe(false);
  await pass(2 * 60);
  expect(route.closed).toBe(true);
});

test("the sleep timer ends in picture-in-picture, where Android stops the app's timers", async () => {
  server.episodes = [episode(1)];
  await openPlayer(server.episodes[0]);
  await tap(() => shown.menus.setSleepTimer(15));
  await fromVideo("onPictureInPictureChange", { isActive: true });
  // Only the clock moves on, and the video keeps saying where it is
  const start = Date.now();
  jest.setSystemTime(start + 14 * 60_000);
  await watchUntil(14 * 60);
  expect(route.closed).toBe(false);
  jest.setSystemTime(start + 15 * 60_000);
  await watchUntil(15 * 60);
  expect(route.closed).toBe(true);
});
