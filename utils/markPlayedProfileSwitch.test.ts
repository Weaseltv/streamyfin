import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { atom, createStore, Provider } from "jotai";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const SHOW = "0123456789abcdef0123456789abcdef";
const REMOVED = JSON.stringify({
  value: { [SHOW]: "2026-12-01T10:00:00.000" },
});

/** Every request the server gets, as "<profile> <method> <endpoint>". */
let requests: string[] = [];
let playedRequest = Promise.withResolvers<void>();
const signIn = (profile: string) =>
  new Jellyfin({
    clientInfo: { name: "test", version: "1" },
    deviceInfo: { name: "test", id: "test" },
  }).createApi(
    "https://server.test",
    profile,
    axios.create({
      adapter: async (config: InternalAxiosRequestConfig) => {
        const endpoint = new URL(axios.getUri(config)).pathname.split("/")[1];
        requests.push(`${profile} ${config.method} ${endpoint}`);
        if (endpoint === "UserPlayedItems") await playedRequest.promise;
        return {
          data: { CustomPrefs: { removeNextUp: REMOVED } },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      },
    }),
  );

mock.module("react-native", () => ({
  Linking: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  PixelRatio: { get: () => 3 },
  Platform: { OS: "ios", isTV: false },
}));
mock.module("react-native-mmkv", () => ({ createMMKV: () => ({}) }));
const apiAtom = atom<unknown>(null);
const userAtom = atom<unknown>(null);
mock.module("@/providers/JellyfinProvider", () => ({ apiAtom, userAtom }));
mock.module("@/providers/NetworkStatusProvider", () => ({
  useNetworkStatus: () => ({ isConnected: true }),
}));
mock.module("@/providers/DownloadProvider", () => ({
  useDownloadActions: () => ({
    getDownloadedItemById: () => undefined,
    getDownloadedItems: () => [],
  }),
}));
mock.module("@/hooks/useHaptic", () => ({ useHaptic: () => () => {} }));

const { storage } = await import("@/utils/mmkv");
const original = Object.getOwnPropertyDescriptor(storage, "getString");
storage.getString = () => undefined;
afterAll(() => {
  if (original) Object.defineProperty(storage, "getString", original);
  else Reflect.deleteProperty(storage, "getString");
});

const { useMarkAsPlayed } = await import("@/hooks/useMarkAsPlayed");

const episode = { Id: "episode", Type: "Episode", SeriesId: SHOW } as const;
const KEY = ["item", "episode"];
let store = createStore();
let client = new QueryClient();

const openProfile = (profile: string, position: number) => {
  client.clear();
  store.set(apiAtom, signIn(profile));
  store.set(userAtom, { Id: profile });
  client.setQueryData(KEY, {
    ...episode,
    UserData: { PlaybackPositionTicks: position, Played: false },
  });
};
const shown = () => client.getQueryData<{ UserData: object }>(KEY)?.UserData;

/** The played button exactly as the app's screens get it. */
function markPlayed() {
  let toggle!: ReturnType<typeof useMarkAsPlayed>;
  const Screen = () => {
    toggle = useMarkAsPlayed([episode]);
    return null;
  };
  renderToString(
    createElement(
      Provider,
      { store },
      createElement(QueryClientProvider, { client }, createElement(Screen)),
    ),
  );
  return toggle(true);
}

beforeEach(() => {
  requests = [];
  playedRequest = Promise.withResolvers();
  store = createStore();
  client = new QueryClient();
  openProfile("anna", 10);
});

test("marking played puts the show back in Next Up for the same profile", async () => {
  const done = markPlayed();
  playedRequest.resolve();
  await done;
  expect(requests[0]).toBe("anna post UserPlayedItems");
  expect(requests.at(-1)).toBe("anna post DisplayPreferences");
  expect(shown()).toMatchObject({ Played: true, PlaybackPositionTicks: 0 });
  expect(client.getQueryState(KEY)?.isInvalidated).toBe(true);
});

test("a failed action restores what the same profile saw", async () => {
  const done = markPlayed();
  playedRequest.reject(new AxiosError("no answer"));
  await done;
  expect(shown()).toEqual({ Played: false, PlaybackPositionTicks: 10 });
});

test("an action that finishes after a profile switch leaves the next profile alone", async () => {
  const done = markPlayed();
  openProfile("ben", 50);
  playedRequest.resolve();
  await done;
  expect(requests).toEqual(["anna post UserPlayedItems"]);
  expect(client.getQueryState(KEY)?.isInvalidated).toBe(false);
});

test("an action that fails after a profile switch leaves the next profile alone", async () => {
  const done = markPlayed();
  openProfile("ben", 50);
  playedRequest.reject(new AxiosError("no answer"));
  await done;
  expect(shown()).toEqual({ Played: false, PlaybackPositionTicks: 50 });
  expect(requests).toEqual(["anna post UserPlayedItems"]);
});
