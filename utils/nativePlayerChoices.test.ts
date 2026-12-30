import { afterEach, beforeEach, expect, test } from "bun:test";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import { act } from "react";
import {
  closeApp,
  openApp,
  openFile,
  phoneShows,
  play,
  player,
  server,
  settle,
  watch,
} from "./testing/nativePlayer";

const id = (number: number) => `${number}`.repeat(32);
const [A, B, C] = [id(1), id(2), id(3)];
const episode = (Id: string): BaseItemDto => ({
  Id,
  Type: "Episode",
  SeriesId: id(9),
  RunTimeTicks: 1,
});

/** Makes the next answer about something wait until it is let go. */
const holdAnswer = (about: string) => {
  let letGo = () => {};
  const held = new Promise<void>((done) => {
    letGo = done;
  });
  server.before = (path) => {
    if (!path.includes(about)) return;
    server.before = () => undefined;
    return held;
  };
  return async () => {
    letGo();
    await settle();
  };
};

beforeEach(async () => {
  await openApp();
  server.episodes = [A, B, C].map(episode);
});
afterEach(closeApp);

test("a player closed during a quality change stays closed", async () => {
  await watch(A);
  const answer = holdAnswer("PlaybackInfo");
  await player("onQualitySelected", { bitrateValue: 2e6, positionSec: 60 });
  await player("onDismiss", { positionSec: 61 });
  await answer();
  expect(phoneShows).toEqual([["present", A]]);
});

test("of two quick plays only the last one opens", async () => {
  const answer = holdAnswer(`${A}/PlaybackInfo`);
  await act(async () => play({ ItemIds: [A] }));
  await settle();
  const second = holdAnswer(`${B}/PlaybackInfo`);
  await act(async () => play({ ItemIds: [B] }));
  await answer();
  await second();
  expect(phoneShows).toEqual([["present", B]]);
});

test("the episode picked last is the one that plays", async () => {
  await watch(A);
  const answer = holdAnswer(`/Items/${B}`);
  await player("onEpisodeSelected", { itemId: B, positionSec: 60 });
  await player("onEpisodeSelected", { itemId: C, positionSec: 61 });
  await openFile();
  await answer();
  expect(phoneShows).toEqual([
    ["present", A],
    ["replace", C],
  ]);
});

test("an episode picked just before closing doesn't open", async () => {
  await watch(A);
  const answer = holdAnswer(`/Items/${B}`);
  await player("onEpisodeSelected", { itemId: B, positionSec: 60 });
  await player("onDismiss", { positionSec: 61 });
  await answer();
  expect(phoneShows).toEqual([["present", A]]);
});
