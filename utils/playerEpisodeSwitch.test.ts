import { afterEach, expect, test } from "bun:test";
import {
  closePlayer,
  episode,
  openPlayer,
  pass,
  server,
  shown,
  tap,
  watchUntil,
} from "./testing/player";

afterEach(closePlayer);

test("the last thing said about an episode is where it stopped", async () => {
  const [first, next] = [episode(1), episode(2)];
  server.episodes = [first, next];
  await openPlayer(first);
  await watchUntil(900);
  server.reports = [];
  await tap(shown.chrome.center.goToNextEpisode);
  await pass(1);
  expect(server.reports).toEqual([
    ["Playing/Stopped", first.Id!, "source 1", 900],
    ["Playing", next.Id!, "source 2", 0],
  ]);
});
