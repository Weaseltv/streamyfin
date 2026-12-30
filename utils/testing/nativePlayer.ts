import { mock } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import axios, { type InternalAxiosRequestConfig } from "axios";
import { atom, createStore, Provider } from "jotai";
import { act, createElement } from "react";
import type { buildNativePlayerConfig } from "@/utils/nativePlayer/buildNativePlayerConfig";
import { mount } from "./mount";

type Config = NonNullable<
  Awaited<ReturnType<typeof buildNativePlayerConfig>>
>["config"];

/**
 * The app's real side of the iPhone's own player. That player, the phone and
 * the server are stand-ins.
 */
const SECOND = 10_000_000;
export const MOVIE = "0123456789abcdef0123456789abcdef";

export const server = {
  /** What it hears about playback: [event, second, stream]. */
  reports: [] as [string, number, string][],
  streams: 0,
  episodes: [] as BaseItemDto[],
  /** Lets an answer wait. */
  before: (_path: string): unknown => undefined,
};
const api = new Jellyfin({
  clientInfo: { name: "test", version: "1" },
  deviceInfo: { name: "test", id: "test" },
}).createApi(
  "https://server.test",
  "token",
  axios.create({
    adapter: async (config: InternalAxiosRequestConfig) => {
      const path = new URL(axios.getUri(config)).pathname;
      const [, event] = path.match(/^\/Sessions\/(Playing.*)$/) ?? [];
      if (event) {
        const { PositionTicks, PlaySessionId } = JSON.parse(config.data);
        server.reports.push([event, PositionTicks / SECOND, PlaySessionId]);
      }
      await server.before(path);
      const id = path.match(/[0-9a-f]{32}/)?.[0];
      return {
        data: path.endsWith("/PlaybackInfo")
          ? {
              PlaySessionId: `stream ${++server.streams}`,
              MediaSources: [
                { Id: "source", TranscodingUrl: "/stream", MediaStreams: [] },
              ],
            }
          : path.endsWith("/Episodes")
            ? { Items: server.episodes }
            : (server.episodes.find(({ Id }) => Id === id) ?? {
                Id: MOVIE,
                Type: "Movie",
                RunTimeTicks: 7200 * SECOND,
              }),
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    },
  }),
);

const phone = {
  OS: "ios",
  isTV: false,
  select: (of: { ios?: unknown }) => of.ios,
};
mock.module("react-native", () => ({
  AppState: { addEventListener: () => ({ remove() {} }) },
  NativeModules: {},
  PixelRatio: { get: () => 3 },
  Platform: phone,
}));
mock.module("react-native-mmkv", () => ({
  createMMKV: () => ({ getString() {}, set() {}, get() {}, setAny() {} }),
}));
mock.module("expo", () => ({ requireOptionalNativeModule: () => null }));
mock.module("expo-file-system", () => ({ File: class {} }));
mock.module("expo-secure-store", () => ({}));
mock.module("expo-crypto", () => ({}));
const router = {
  push: (href: string) => {
    const page = new URL(href, "https://app.test");
    phoneShows.push(["page", page.searchParams.get("itemId")!]);
  },
};
mock.module("expo-router", () => ({ router, useRouter: () => router }));
mock.module("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
mock.module("@/components/BitrateSelector", () => ({
  BITRATES: [{ key: "Max", value: undefined }],
}));
mock.module("@/packages/expo-screen-orientation", () => ({
  OrientationLock: {},
}));
const apiAtom = atom<unknown>(api);
const userAtom = atom<unknown>({ Id: "anna" });
mock.module("@/providers/JellyfinProvider", () => ({ apiAtom, userAtom }));
const downloads = {
  getDownloadedItemById: () => undefined,
  getDownloadedItems: () => [],
};
mock.module("@/providers/DownloadProvider", () => ({
  useDownload: () => downloads,
  useDownloadActions: () => downloads,
}));
mock.module("@/hooks/useNetworkStatus", () => ({
  useNetworkStatus: () => ({ isConnected: true }),
}));
mock.module("@/hooks/useOrientation", () => ({
  useOrientation: () => ({ lockOrientation() {}, unlockOrientation() {} }),
}));
/** Starts playback from another device. */
export let play: (command: object) => void;
const socket = {
  subscribe: (_type: string, onPlay: typeof play) => {
    play = onPlay;
    return () => {};
  },
};
mock.module("@/providers/WebSocketProvider", () => ({
  useWebSocketContext: () => socket,
  useWebSocketMessage() {},
}));

// The iPhone's own player: it only says what the app needs to hear.
/** What came on screen: how, and which item. */
export const phoneShows: [
  "present" | "replace" | "dismiss" | "page",
  string?,
][] = [];
const opens = (how: "present" | "replace") => async (config: Config) => {
  phoneShows.push([how, config.metadata?.itemId]);
};
const listeners: Record<string, (payload: object) => void> = {};
const done = async () => {};
mock.module("@/modules/mpv-player", () => ({
  addNativePlayerListener: (event: string, hear: (p: object) => void) => {
    listeners[event] = hear;
    return { remove() {} };
  },
  isNativePlayerModuleAvailable: () => true,
  isNativePlayerPresented: () =>
    ["present", "replace"].includes(`${phoneShows.at(-1)?.[0]}`),
  dismissNativePlayer: async () => void phoneShows.push(["dismiss"]),
  loadNativePlayerStream: opens("replace"),
  presentNativePlayer: opens("present"),
  nativePlayerGetSubtitleTracks: async () => [],
  ...Object.fromEntries(
    [
      "nativePlayerAddExternalSubtitle",
      "nativePlayerDisableSubtitles",
      "nativePlayerPause",
      "nativePlayerPlay",
      "nativePlayerSeekTo",
      "nativePlayerSetAudioTrack",
      "nativePlayerSetSubtitleTrack",
      "updateNativePlayerEpisodeList",
      "updateNativePlayerNextEpisode",
      "updateNativePlayerSegments",
      "updateNativePlayerSubtitleSearch",
      "updateNativePlayerTrackMenus",
    ].map((name) => [name, done]),
  ),
}));
const { NativePlayerProvider } = await import(
  "@/providers/NativePlayerProvider"
);

/** Lets answers and what follows from them arrive. */
export const settle = () =>
  act(() => new Promise<void>((r) => setTimeout(r, 5)));
/** Something the player tells the app. */
export const player = async (event: string, payload: object = {}) => {
  await act(async () => listeners[event](payload));
  await settle();
};
export const at = (second: number) =>
  player("onProgress", { position: second, duration: 7200 });
/** The player's own order: it takes the stream, then opens the file. */
export const openFile = async (duringOpening?: () => Promise<void>) => {
  await player("onLoad");
  if (server.streams === 1)
    await player("onPlaybackStateChange", { isPaused: false, isPlaying: true });
  await player("onPlaybackStateChange", { isLoading: true });
  await duringOpening?.();
  await player("onPlaybackStateChange", { isReadyToSeek: true });
  await player("onPlaybackStateChange", { isLoading: false });
};

let app: Awaited<ReturnType<typeof mount>>;
/** Starts the app. Close it with `closeApp`. */
export async function openApp() {
  phoneShows.length = 0;
  Object.assign(server, {
    reports: [],
    streams: 0,
    episodes: [],
    before: () => undefined,
  });
  app = await mount(
    createElement(
      Provider,
      { store: createStore() },
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(NativePlayerProvider),
      ),
    ),
  );
}
export const closeApp = () => app.unmount();
/** Starts an item from another device and lets it play. */
export async function watch(id = MOVIE) {
  await act(async () => play({ ItemIds: [id] }));
  await settle();
  await openFile();
}
