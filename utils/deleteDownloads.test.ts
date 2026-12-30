import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { atom } from "jotai";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const FILES = "file:///data/user/0/tv.theweasel.weaselplex.phone/files/";
const onDisk = new Set<string>();
/** Videos the phone refuses to delete. */
const stuck = new Set<string>();
const toasts: string[] = [];

class TestFile {
  uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("");
  }
  get exists() {
    return onDisk.has(this.uri);
  }
  delete() {
    if (stuck.has(this.uri)) throw new Error("the phone refused");
    onDisk.delete(this.uri);
  }
}
mock.module("expo-file-system", () => ({
  File: TestFile,
  Directory: TestFile,
  Paths: { document: FILES, cache: FILES },
}));
mock.module("react-native-mmkv", () => ({ createMMKV: () => ({}) }));
mock.module("react-native", () => ({
  Linking: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  PixelRatio: { get: () => 3 },
  Platform: { OS: "ios", isTV: false },
}));
mock.module("expo-file-system/legacy", () => ({
  createDownloadResumable: () => {},
}));
mock.module("expo-secure-store", () => ({}));
mock.module("expo-crypto", () => ({ randomUUID: () => "device" }));
mock.module("react-native-device-info", () => ({ default: {} }));
mock.module("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { count?: number }) =>
      `${key.split(".").pop()}${values?.count ?? ""}`,
  }),
}));
mock.module("sonner-native", () => ({
  toast: {
    success: (text: string) => toasts.push(`ok: ${text}`),
    error: (text: string) => toasts.push(`error: ${text}`),
    info: () => {},
  },
}));
mock.module("@/modules/background-downloader", () => ({ default: {} }));
mock.module("@/providers/JellyfinProvider", () => ({
  apiAtom: atom(null),
  userAtom: atom(null),
}));

const { storage } = await import("@/utils/mmkv");
const originals = ["getString", "set", "remove"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(storage, name)] as const,
);
const saved = new Map<string, string>();
Object.assign(storage, {
  getString: (key: string) => saved.get(key),
  set: (key: string, value: string) => void saved.set(key, value),
  remove: (key: string) => saved.delete(key),
});
afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(storage, name, original);
    else Reflect.deleteProperty(storage, name);
  }
});

const { getAllDownloadedItems, saveDownloadsDatabase } = await import(
  "@/providers/Downloads/database"
);
const { useDownloadOperations } = await import(
  "@/providers/Downloads/hooks/useDownloadOperations"
);

let refreshes = 0;
/** The delete actions exactly as the app's screens get them. */
function deleteActions() {
  let actions!: ReturnType<typeof useDownloadOperations>;
  const Screen = () => {
    actions = useDownloadOperations({
      processes: [],
      setProcesses: () => {},
      removeProcess: () => {},
      api: null,
      onDataChange: () => {
        refreshes++;
      },
    });
    return null;
  };
  renderToString(createElement(Screen));
  return actions;
}

const movie = (id: string) => ({
  item: { Id: id, Name: id, Type: "Movie" },
  mediaSource: {},
  videoFilePath: `${FILES}${id}.mp4`,
  videoFileSize: 1,
  userData: {},
});
const listed = () => getAllDownloadedItems().map(({ item }) => item?.Id);
const storedMovies = () =>
  Object.keys(JSON.parse(saved.get("downloads.v2.json")!).movies);

beforeEach(() => {
  onDisk.clear();
  stuck.clear();
  toasts.length = 0;
  refreshes = 0;
  saveDownloadsDatabase({
    movies: { fine: movie("fine"), stuck: movie("stuck") },
    series: {},
    other: {},
  } as never);
  onDisk.add(`${FILES}fine.mp4`).add(`${FILES}stuck.mp4`);
  stuck.add(`${FILES}stuck.mp4`);
});

test("a download whose video can't be deleted stays listed and can be retried", async () => {
  const { deleteFile } = deleteActions();
  await deleteFile("stuck");
  expect(listed()).toEqual(["fine", "stuck"]);
  expect(storedMovies()).toEqual(["fine", "stuck"]);
  expect(toasts).toEqual(["error: could_not_delete_download"]);

  stuck.clear();
  await deleteFile("stuck");
  expect(listed()).toEqual(["fine"]);
  expect([...onDisk]).toEqual([`${FILES}fine.mp4`]);
  expect(toasts.at(-1)).toBe("ok: file_deleted");
  expect(refreshes).toBe(1);
});

test("Delete all keeps what it couldn't delete and says it failed", async () => {
  const { deleteAllFiles } = deleteActions();
  await expect(deleteAllFiles()).rejects.toThrow();
  expect(listed()).toEqual(["stuck"]);
  expect(storedMovies()).toEqual(["stuck"]);
  expect(toasts).toEqual([]);
  expect(refreshes).toBe(1);

  stuck.clear();
  await deleteAllFiles();
  expect(listed()).toEqual([]);
  expect([...onDisk]).toEqual([]);
  expect(toasts).toEqual(["ok: all_files_deleted"]);
});

test("Delete all movies counts only what it deleted and says it failed", async () => {
  const { deleteFileByType } = deleteActions();
  await expect(deleteFileByType("Movie")).rejects.toThrow();
  expect(listed()).toEqual(["stuck"]);
  expect(toasts).toEqual(["ok: files_deleted_by_type1"]);
  expect(refreshes).toBe(1);
});

test("Delete all still clears entries the app can no longer read", async () => {
  saveDownloadsDatabase({
    movies: { old: { videoFilePath: `${FILES}fine.mp4` } },
    series: {},
    other: {},
  } as never);
  await deleteActions().deleteAllFiles();
  expect(storedMovies()).toEqual([]);
});
