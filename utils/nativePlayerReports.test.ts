import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  at,
  closeApp,
  openApp,
  openFile,
  player,
  server,
  watch,
} from "./testing/nativePlayer";

beforeEach(openApp);
afterEach(closeApp);

test("progress is still reported after another quality is picked", async () => {
  await watch();
  await at(900);
  expect(server.reports.at(-1)).toEqual(["Playing/Progress", 900, "stream 1"]);

  // The film keeps playing, so the player has no "playing" to announce.
  await player("onQualitySelected", { bitrateValue: 2e6, positionSec: 905 });
  server.reports = [];
  // A last word from the old stream is no progress of the new one.
  await openFile(() => at(904));
  expect(server.reports).toEqual([]);
  await at(910);
  expect(server.reports).toEqual([["Playing/Progress", 910, "stream 2"]]);
});
