import { afterAll, beforeEach, expect, mock, test } from "bun:test";

const PHONE_FILES = "file:///data/user/0/tv.theweasel.weaselplex.phone/files/";
const onDisk = new Set<string>();
let platform = "android";

// The other names keep this fake usable by any test file that loads after it.
mock.module("expo-file-system", () => ({
  Directory: class {},
  Paths: { document: PHONE_FILES, cache: PHONE_FILES },
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("");
      if (this.uri.includes("unreadable")) throw new Error("no access");
    }
    get exists() {
      return onDisk.has(this.uri);
    }
  },
}));
mock.module("react-native-mmkv", () => ({ createMMKV: () => ({}) }));
mock.module("react-native", () => ({
  Linking: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  PixelRatio: { get: () => 3 },
  Platform: {
    get OS() {
      return platform;
    },
    isTV: false,
  },
}));

const { storage } = await import("@/utils/mmkv");
const original = Object.getOwnPropertyDescriptor(storage, "getString");
const KEY = "downloads.v2.json";
let stored = "";
storage.getString = (key: string) => (key === KEY ? stored : undefined);
afterAll(() => {
  platform = "ios"; // what the other test files expect
  if (original) Object.defineProperty(storage, "getString", original);
  else Reflect.deleteProperty(storage, "getString");
});

const video = (id: string, name = `${id}.mp4`) => ({
  item: { Id: id },
  videoFilePath: `${PHONE_FILES}${name}`,
  videoFileName: name,
});
const library = {
  movies: { kept: video("kept"), lost: video("lost") },
  series: {
    mixed: {
      seriesInfo: { Id: "mixed" },
      seasons: {
        1: { episodes: { 1: video("e1"), 2: video("e2") } },
        2: { episodes: { 1: video("e3") } },
      },
    },
    gone: {
      seriesInfo: { Id: "gone" },
      seasons: { 1: { episodes: { 1: video("e4") } } },
    },
  },
  other: { odd: video("odd", "unreadable.mp4") },
};

/** A fresh copy of the module: it reads the stored list once per app start. */
let starts = 0;
const startApp = () =>
  import(`@/providers/Downloads/database?start=${starts++}`) as Promise<
    typeof import("@/providers/Downloads/database")
  >;

beforeEach(() => {
  platform = "android";
  stored = JSON.stringify(library);
  onDisk.clear();
});

test("after a transfer, downloads without their video stream like any other title", async () => {
  onDisk.add(`${PHONE_FILES}kept.mp4`).add(`${PHONE_FILES}e1.mp4`);
  const downloads = await startApp();

  expect(downloads.getDownloadedItemById("lost")).toBeUndefined();
  expect(downloads.getDownloadedItemById("e4")).toBeUndefined();
  expect(downloads.getAllDownloadedItems().map(({ item }) => item.Id)).toEqual([
    "kept",
    "e1",
    "odd",
  ]);
  const { series } = downloads.getDownloadsDatabase();
  expect(Object.keys(series)).toEqual(["mixed"]);
  expect(Object.keys(series.mixed.seasons)).toEqual(["1"]);
});

test("downloads that are all still there are kept as stored", async () => {
  for (const name of ["kept", "lost", "e1", "e2", "e3", "e4"]) {
    onDisk.add(`${PHONE_FILES}${name}.mp4`);
  }
  const downloads = await startApp();
  expect(JSON.stringify(downloads.getDownloadsDatabase())).toBe(stored);
});

test("a stale path is kept when the video is in the app's own folder", async () => {
  const moved = { ...video("kept"), videoFilePath: "/old/place/kept.mp4" };
  stored = JSON.stringify({ movies: { kept: moved }, series: {}, other: {} });
  onDisk.add(`${PHONE_FILES}kept.mp4`);
  const downloads = await startApp();
  expect(downloads.getDownloadedItemById("kept")).toBeDefined();
});

test("the iPhone app keeps every entry, as before", async () => {
  platform = "ios";
  const downloads = await startApp();
  expect(JSON.stringify(downloads.getDownloadsDatabase())).toBe(stored);
});
