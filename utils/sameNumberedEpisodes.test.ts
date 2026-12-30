import { afterAll, beforeEach, expect, mock, test } from "bun:test";

const FILES = "file:///data/user/0/tv.theweasel.weaselplex.phone/files/";
const onDisk = new Set<string>();

mock.module("expo-file-system", () => ({
  Directory: class {},
  Paths: { document: FILES, cache: FILES },
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("");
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
  Platform: { OS: "android", isTV: false },
}));

const { storage } = await import("@/utils/mmkv");
const originals = ["getString", "set"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(storage, name)] as const,
);
const KEY = "downloads.v2.json";
const saved = new Map<string, string>();
Object.assign(storage, {
  getString: (key: string) => saved.get(key),
  set: (key: string, value: string) => void saved.set(key, value),
});
afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(storage, name, original);
    else Reflect.deleteProperty(storage, name);
  }
});

/** A fresh copy of the module: it reads the stored list once per app start. */
let starts = 0;
const startApp = () =>
  import(`@/providers/Downloads/database?sameNumber=${starts++}`) as Promise<
    typeof import("@/providers/Downloads/database")
  >;

const episode = (id: string, IndexNumber: number, position = 0) => {
  onDisk.add(`${FILES}${id}.mp4`);
  return {
    item: {
      Id: id,
      Type: "Episode",
      SeriesId: "show",
      SeriesName: "Show",
      ParentIndexNumber: 1,
      IndexNumber,
      UserData: { PlaybackPositionTicks: position },
    },
    videoFilePath: `${FILES}${id}.mp4`,
    videoFileName: `${id}.mp4`,
  } as never;
};
type Downloads = Awaited<ReturnType<typeof startApp>>;
const ids = (downloads: Downloads) =>
  downloads.getAllDownloadedItems().map(({ item }) => item.Id);

/** The list as every released version has stored it: by episode number. */
const oldList = () =>
  JSON.stringify({
    movies: {},
    series: {
      show: {
        seriesInfo: { Id: "show", Name: "Show", Type: "Series" },
        seasons: {
          1: { episodes: { 1: episode("a", 1), 2: episode("b", 2) } },
        },
      },
    },
    other: {},
  });

beforeEach(() => {
  onDisk.clear();
  saved.clear();
});

test("two episodes with the same number are both kept, played and deleted apart", async () => {
  let downloads = await startApp();
  downloads.addDownloadedItem(episode("first", 5));
  downloads.addDownloadedItem(episode("second", 5));
  expect(ids(downloads)).toEqual(["first", "second"]);

  downloads.updateDownloadedItem("second", episode("second", 5, 30));
  const position = (id: string) =>
    downloads.getDownloadedItemById(id)?.item.UserData?.PlaybackPositionTicks;
  expect([position("first"), position("second")]).toEqual([0, 30]);

  downloads = await startApp();
  expect(ids(downloads)).toEqual(["first", "second"]);
  expect([position("first"), position("second")]).toEqual([0, 30]);

  downloads.removeDownloadedItem("first");
  downloads = await startApp();
  expect(ids(downloads)).toEqual(["second"]);
});

test("a list stored by an earlier version keeps every entry and its form", async () => {
  const stored = oldList();
  saved.set(KEY, stored);
  const downloads = await startApp();
  expect(ids(downloads)).toEqual(["a", "b"]);

  downloads.addDownloadedItem(episode("other-b", 2));
  downloads.addDownloadedItem(episode("c", 3));
  expect(ids(await startApp()).sort()).toEqual(["a", "b", "c", "other-b"]);

  downloads.removeDownloadedItem("other-b");
  downloads.removeDownloadedItem("c");
  expect(saved.get(KEY)).toBe(stored);
});

test("downloading an episode again replaces its entry", async () => {
  saved.set(KEY, oldList());
  const downloads = await startApp();
  downloads.addDownloadedItem(episode("a", 1, 10));
  downloads.addDownloadedItem(episode("other-b", 2));
  downloads.removeDownloadedItem("b");
  downloads.addDownloadedItem(episode("other-b", 2, 20));
  expect(ids(downloads)).toEqual(["a", "other-b"]);
  expect(
    downloads
      .getAllDownloadedItems()
      .map(({ item }) => item.UserData?.PlaybackPositionTicks),
  ).toEqual([10, 20]);
});
