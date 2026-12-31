import { expect, test } from "bun:test";
import {
  closePlayer,
  episode,
  fromVideo,
  openPlayer,
  SECOND,
  server,
  watchUntil,
} from "./testing/player";

const first = episode(1, { UserData: { PlaybackPositionTicks: 300 * SECOND } });
server.episodes = [first];
/** The place the server keeps. */
const kept = () => server.reports.at(-1);

test("a video paused in the floating window keeps its place", async () => {
  await openPlayer(first);
  await watchUntil(900);
  await fromVideo("onPictureInPictureChange", { isActive: true });
  await fromVideo("onPlaybackStateChange", { isPaused: true });
  await fromVideo("onPictureInPictureChange", { isActive: false });
  await closePlayer();
  expect(kept()).toEqual(["Playing/Stopped", first.Id!, "source 1", 900]);
});

test("a video that never started keeps the place from last time", async () => {
  await openPlayer(first);
  await closePlayer();
  expect(kept()).toEqual(["Playing/Stopped", first.Id!, "source 1", 300]);
});
