import { afterEach, expect, test } from "bun:test";
import type { DownloadedItem } from "@/providers/Downloads/types";
import {
  closePlayer,
  downloaded,
  episode,
  file,
  openPlayer,
  pass,
  route,
  shown,
  tap,
} from "./testing/player";

afterEach(closePlayer);

const row = (label: string) =>
  shown.menus.subtitleTracks.find(
    ({ name }: { name: string }) => name === label,
  );
const pick = async (label: string, from = row(label)) => {
  await tap(from.setTrack);
  await pass(1);
};

test("a lost subtitle file leaves the downloaded video as it is", async () => {
  const subtitle = (Index: number, DisplayTitle: string) => ({
    Type: "Subtitle" as const,
    Index,
    DisplayTitle,
    IsExternal: true,
    DeliveryMethod: "External" as const,
    DeliveryUrl: `/downloads/${Index}.srt`,
  });
  const item = episode(1);
  downloaded.push({
    item,
    mediaSource: {
      Id: "source 1",
      MediaStreams: [subtitle(2, "English"), subtitle(3, "French")],
    },
    videoFilePath: "/downloads/1.mkv",
  } as unknown as DownloadedItem);
  // The French file is gone, so the player could only open the English one.
  file.subtitles = [{ id: 1, external: true, externalOrdinal: 0 }];

  await openPlayer(item, { offline: "true", subtitleIndex: "2" });
  await pick("French");
  expect(route.replaced).toBeUndefined();
  // The menu keeps showing what is on screen
  expect(route.params.subtitleIndex).toBe("2");
  await pick("Disable");
  expect(route.params.subtitleIndex).toBe("-1");

  // The Android menu keeps its rows for a while: this one is from before
  // English was picked
  const french = row("French");
  await pick("English");
  await pick("French", french);
  expect(route.params.subtitleIndex).toBe("2");
});
