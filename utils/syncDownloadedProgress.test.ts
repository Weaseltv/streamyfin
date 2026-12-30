import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import axios, { type InternalAxiosRequestConfig } from "axios";
import { atom } from "jotai";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

/** What the server knows, and what the app sent it. */
let serverItem: { Id: string; UserData: Record<string, unknown> };
let sent: Record<string, unknown>[] = [];
/** Set to hold the server's answer until the test lets it go. */
let answer = Promise.resolve();
const api = new Jellyfin({
  clientInfo: { name: "test", version: "1" },
  deviceInfo: { name: "test", id: "test" },
}).createApi(
  "https://server.test",
  "token",
  axios.create({
    adapter: async (config: InternalAxiosRequestConfig) => {
      if (config.method === "post") sent.push(JSON.parse(config.data));
      else await answer;
      return {
        data: serverItem,
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    },
  }),
);

mock.module("expo-file-system", () => ({
  Directory: class {},
  File: class {},
  Paths: { document: "file:///files/", cache: "file:///files/" },
}));
mock.module("react-native-mmkv", () => ({ createMMKV: () => ({}) }));
mock.module("react-native", () => ({
  Linking: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  PixelRatio: { get: () => 3 },
  Platform: { OS: "ios", isTV: false },
}));
mock.module("@/providers/JellyfinProvider", () => ({
  apiAtom: atom(api),
  userAtom: atom({ Id: "user" }),
}));
mock.module("@/providers/NetworkStatusProvider", () => ({
  useNetworkStatus: () => ({ isConnected: true }),
}));

const { storage } = await import("@/utils/mmkv");
const originals = ["getString", "set"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(storage, name)] as const,
);
Object.assign(storage, { getString: () => undefined, set: () => {} });
afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(storage, name, original);
    else Reflect.deleteProperty(storage, name);
  }
});

const downloads = await import("@/providers/Downloads/database");
mock.module("@/providers/DownloadProvider", () => ({
  useDownloadActions: () => downloads,
}));
const { useTwoWaySync } = await import("@/hooks/useTwoWaySync");

/** The sync exactly as the app's screens get it. */
function getSync() {
  let sync!: ReturnType<typeof useTwoWaySync>["syncPlaybackState"];
  const Screen = () => {
    sync = useTwoWaySync().syncPlaybackState;
    return null;
  };
  renderToString(createElement(Screen));
  return sync;
}

const at = (minute: number) => `2026-12-29T20:${minute}:00.000Z`;
const movie = (position: number, minute: number, videoFilePath = "/old.mp4") =>
  ({
    item: {
      Id: "movie",
      Type: "Movie",
      UserData: { PlaybackPositionTicks: position, LastPlayedDate: at(minute) },
    },
    videoFilePath,
    progressUserId: "user",
  }) as never;
const saved = () => downloads.getDownloadedItemById("movie");

beforeEach(() => {
  sent = [];
  answer = Promise.resolve();
  downloads.setDownloadsUser("user");
  downloads.clearAllDownloadedItems();
  downloads.addDownloadedItem(movie(10, 10));
  serverItem = {
    Id: "movie",
    UserData: { PlaybackPositionTicks: 20, LastPlayedDate: at(20) },
  };
});

/** Starts a sync and runs `meanwhile` before the server has answered. */
async function syncWhile(meanwhile: () => void) {
  const { promise, resolve } = Promise.withResolvers<void>();
  answer = promise;
  const syncing = getSync()("movie");
  meanwhile();
  resolve();
  return await syncing;
}

test("newer progress from the server is saved on the phone", async () => {
  expect(await getSync()("movie")).toBe(false);
  expect(saved()?.item.UserData?.PlaybackPositionTicks).toBe(20);
  expect(sent).toEqual([]);
});

test("a movie deleted while the server answers stays deleted", async () => {
  await syncWhile(() => downloads.removeDownloadedItem("movie"));
  expect(downloads.getAllDownloadedItems()).toEqual([]);
});

test("progress made while the server answers is kept and sent", async () => {
  const updated = await syncWhile(() =>
    downloads.updateDownloadedItem("movie", movie(30, 30)),
  );
  expect(saved()?.item.UserData?.PlaybackPositionTicks).toBe(30);
  expect(sent).toMatchObject([
    { PlaybackPositionTicks: 30, LastPlayedDate: at(30) },
  ]);
  expect(updated).toBe(true);
});

test("a movie downloaded again while the server answers keeps its new video", async () => {
  await syncWhile(() => {
    downloads.removeDownloadedItem("movie");
    downloads.addDownloadedItem(movie(10, 10, "/new.mp4"));
  });
  expect(saved()?.videoFilePath).toBe("/new.mp4");
  expect(saved()?.item.UserData?.PlaybackPositionTicks).toBe(20);
});

test("updating a movie that isn't downloaded doesn't add it", () => {
  downloads.removeDownloadedItem("movie");
  downloads.updateDownloadedItem("movie", movie(10, 10));
  expect(downloads.getAllDownloadedItems()).toEqual([]);
});
