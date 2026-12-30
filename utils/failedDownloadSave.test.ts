import { afterAll, beforeEach, expect, mock, test } from "bun:test";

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

const { storage } = await import("@/utils/mmkv");
const originals = ["getString", "set"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(storage, name)] as const,
);
const saved = new Map<string, string>();
/** Like the real storage, which throws when the phone can't save. */
let storageFull = false;
Object.assign(storage, {
  getString: (key: string) => saved.get(key),
  set: (key: string, value: string) => {
    if (storageFull) throw new Error(`Failed to set value for key "${key}"!`);
    saved.set(key, value);
  },
});
afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(storage, name, original);
    else Reflect.deleteProperty(storage, name);
  }
});

const downloads = await import("@/providers/Downloads/database");
const movie = (id: string, position = 0) =>
  ({
    item: {
      Id: id,
      Type: "Movie",
      UserData: { PlaybackPositionTicks: position },
    },
    videoFilePath: `/files/${id}.mp4`,
  }) as never;
const listed = () =>
  downloads.getAllDownloadedItems().map(({ item }) => item.Id);
const stored = () =>
  Object.keys(JSON.parse(saved.get("downloads.v2.json")!).movies);

/** Runs `change` while the phone can't save. */
function whileStorageIsFull(change: () => void) {
  storageFull = true;
  expect(change).toThrow("Failed to set value");
  storageFull = false;
}

beforeEach(() => {
  downloads.clearAllDownloadedItems();
  downloads.addDownloadedItem(movie("kept"));
  // The app has shown its downloads, as it has before any download starts
  expect(listed()).toEqual(["kept"]);
});

test("a download that couldn't be saved doesn't come back with the next one", () => {
  whileStorageIsFull(() => downloads.addDownloadedItem(movie("failed")));
  // The app now deletes the video, because the download isn't in the list
  expect(downloads.getDownloadedItemById("failed")).toBeUndefined();

  downloads.addDownloadedItem(movie("next"));
  expect(listed()).toEqual(["kept", "next"]);
  expect(stored()).toEqual(["kept", "next"]);
});

test("a download whose removal couldn't be saved is still listed", () => {
  whileStorageIsFull(() => downloads.removeDownloadedItem("kept"));
  downloads.addDownloadedItem(movie("next"));
  expect(listed()).toEqual(["kept", "next"]);
  expect(stored()).toEqual(["kept", "next"]);
});
