import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import axios, { type InternalAxiosRequestConfig } from "axios";
import { atom, createStore, Provider } from "jotai";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const at = (minute: number) => `2026-12-29T20:${minute}:00.000Z`;
const watched = (position: number, minute: number) => ({
  PlaybackPositionTicks: position,
  LastPlayedDate: at(minute),
});

/** What the server has for each person. */
let server: Record<string, Record<string, unknown>> = {};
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
      const person = new URL(config.url ?? "", "https://server.test")
        .searchParams;
      const id = person.get("userId") ?? "";
      if (config.method === "post") server[id] = JSON.parse(config.data);
      else await answer;
      return {
        data: { Id: "movie", UserData: server[id] },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    },
  }),
);
const userAtom = atom({ Id: "anna" });
const store = createStore();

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
  userAtom,
}));
mock.module("@/providers/NetworkStatusProvider", () => ({
  useNetworkStatus: () => ({ isConnected: true }),
}));

const { storage } = await import("@/utils/mmkv");
const originals = ["getString", "set"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(storage, name)] as const,
);
/** What is really stored on the phone. */
const stored = new Map<string, string>();
Object.assign(storage, {
  getString: (key: string) => stored.get(key),
  set: (key: string, value: string) => stored.set(key, value),
});
afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(storage, name, original);
    else Reflect.deleteProperty(storage, name);
  }
  downloads.setDownloadsUser(undefined);
});

const downloads = await import("@/providers/Downloads/database");
mock.module("@/providers/DownloadProvider", () => ({
  useDownloadActions: () => downloads,
}));
const { useTwoWaySync } = await import("@/hooks/useTwoWaySync");

function openProfile(Id: string) {
  store.set(userAtom, { Id });
  downloads.setDownloadsUser(Id);
}

/** Syncs the movie as the person whose profile is open, as Home does. */
function sync() {
  let run!: ReturnType<typeof useTwoWaySync>["syncPlaybackState"];
  const Screen = () => {
    run = useTwoWaySync().syncPlaybackState;
    return null;
  };
  renderToString(createElement(Provider, { store }, createElement(Screen)));
  return run("movie");
}

const movie = (UserData: object) =>
  ({ item: { Id: "movie", Type: "Movie", UserData } }) as never;
const position = () =>
  downloads.getDownloadedItemById("movie")?.item.UserData
    ?.PlaybackPositionTicks;
const watch = (ticks: number, minute: number) => {
  const local = downloads.getDownloadedItemById("movie")!;
  downloads.updateDownloadedItem("movie", {
    ...local,
    item: { ...local.item, UserData: watched(ticks, minute) },
  });
};

beforeEach(() => {
  answer = Promise.resolve();
  server = { anna: watched(10, 10), ben: watched(500, 15) };
  openProfile("anna");
  downloads.clearAllDownloadedItems();
  downloads.addDownloadedItem(movie(watched(10, 10)));
});

test("opening the next profile doesn't put one person's position on the other", async () => {
  watch(30, 30);
  openProfile("ben");
  await sync();
  expect(server.ben).toEqual(watched(500, 15));
  expect(position()).toBe(500);
});

test("what someone watched offline is still theirs after another profile was open", async () => {
  watch(30, 30);
  openProfile("ben");
  await sync();
  watch(600, 40);
  openProfile("anna");
  expect(position()).toBe(30);
  await sync();
  expect(server.anna).toMatchObject(watched(30, 30));
  openProfile("ben");
  expect(position()).toBe(600);
});

test("someone who never watched the download starts at the beginning", () => {
  watch(30, 30);
  openProfile("cleo");
  expect(position()).toBe(0);
});

test("an answer that arrives after the next profile opened changes nothing for them", async () => {
  server.anna = watched(90, 50);
  const { promise, resolve } = Promise.withResolvers<void>();
  answer = promise;
  const syncing = sync();
  openProfile("ben");
  resolve();
  await syncing;
  expect(position()).toBe(0);
  expect(server.ben).toEqual(watched(500, 15));
});

test("a download that finishes in the next profile keeps its position for who started it", () => {
  downloads.clearAllDownloadedItems();
  openProfile("ben");
  downloads.addDownloadedItem({
    ...(movie(watched(10, 10)) as object),
    progressUserId: "anna",
  } as never);
  expect(position()).toBe(0);
  openProfile("anna");
  expect(position()).toBe(10);
});

test("downloads from an older app version stay with the person signed in, also after a restart", () => {
  downloads.setDownloadsUser(undefined);
  downloads.clearAllDownloadedItems();
  downloads.addDownloadedItem(movie(watched(10, 10)));
  openProfile("anna");
  expect(position()).toBe(10);
  // What the next start of the app finds
  const file = JSON.parse(stored.get("downloads.v2.json")!);
  expect(file.movies.movie.progressUserId).toBe("anna");
});
