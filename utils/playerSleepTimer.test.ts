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
  startVideo,
  tap,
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
