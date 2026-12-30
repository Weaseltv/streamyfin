import { afterEach, expect, mock, test } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import axios, { type InternalAxiosRequestConfig } from "axios";
import { atom, createStore, Provider } from "jotai";
import {
  act,
  createContext,
  createElement,
  type ReactNode,
  useRef,
} from "react";
import { mount } from "./testing/mount";

const MINUTE = 60 * 10_000_000;
const MOVIE = "0123456789abcdef0123456789abcdef";
const Shown = ({ children }: { children?: ReactNode }) => children;
const Nothing = () => null;

/** The server converts every stream, so another audio track needs a new one. */
const source = {
  Id: "source",
  TranscodingUrl: "/videos/stream.m3u8",
  MediaStreams: [
    { Type: "Video", Index: 0 },
    { Type: "Audio", Index: 1, DisplayTitle: "English" },
    { Type: "Audio", Index: 2, DisplayTitle: "French" },
  ],
};
const api = new Jellyfin({
  clientInfo: { name: "test", version: "1" },
  deviceInfo: { name: "test", id: "test" },
}).createApi(
  "https://server.test",
  "token",
  axios.create({
    adapter: async (config: InternalAxiosRequestConfig) => ({
      data: axios.getUri(config).includes("PlaybackInfo")
        ? { PlaySessionId: "session", MediaSources: [source] }
        : { Id: MOVIE, Type: "Movie", RunTimeTicks: 120 * MINUTE },
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    }),
  }),
);

let params: Record<string, string> = {};
let opened: URL | undefined;
const router = {
  replace: (href: string) => {
    opened = new URL(href, "https://app.test");
  },
  setParams() {},
};
const phone = {
  OS: "ios",
  isTV: false,
  select: (o: object) => Reflect.get(o, "ios"),
};
mock.module("react-native", () => ({
  Alert: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  Linking: {},
  NativeModules: {},
  PixelRatio: { get: () => 3 },
  Platform: phone,
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 800, height: 400 }),
  View: Shown,
}));
mock.module("react-native-reanimated", () => ({
  useAnimatedReaction() {},
  useSharedValue: (value: unknown) =>
    useRef({
      value,
      get() {
        return this.value;
      },
      set(next: unknown) {
        this.value = next;
      },
    }).current,
}));
mock.module("react-native-mmkv", () => ({
  createMMKV: () => ({ getString() {}, set() {}, get() {}, setAny() {} }),
}));
mock.module("react-native-volume-manager", () => ({
  addVolumeListener: () => ({ remove() {} }),
  getVolume: async () => ({ volume: 1 }),
}));
mock.module("@expo/vector-icons", () => ({ Ionicons: Nothing }));
mock.module("expo-file-system", () => ({ File: class {} }));
mock.module("expo", () => ({ requireOptionalNativeModule: () => null }));
mock.module("expo-secure-store", () => ({}));
mock.module("expo-crypto", () => ({}));
mock.module("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async () => {},
  deactivateKeepAwake: async () => {},
}));
mock.module("expo-router", () => ({
  useLocalSearchParams: () => params,
  useNavigation: () => ({ addListener: () => () => {} }),
  useRouter: () => router,
}));
mock.module("expo-router/react-navigation", () => ({
  NavigationContext: createContext(undefined),
  StackActions: {},
}));
mock.module("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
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
mock.module("@/providers/InactivityProvider", () => ({
  useInactivity: () => ({
    pauseInactivityTimer() {},
    resumeInactivityTimer() {},
  }),
}));
mock.module("@/hooks/useNetworkStatus", () => ({
  useNetworkStatus: () => ({ isConnected: true }),
}));
mock.module("@/hooks/useHaptic", () => ({ useHaptic: () => () => {} }));
mock.module("@/hooks/useOrientation", () => ({
  useOrientation: () => ({ lockOrientation() {}, unlockOrientation() {} }),
}));
mock.module("@/hooks/useWebsockets", () => ({ useWebSocket() {} }));
mock.module("@/components/Button", () => ({ Button: Nothing }));
mock.module("@/components/Loader", () => ({ Loader: Nothing }));
mock.module("@/components/common/Text", () => ({ Text: Nothing }));
mock.module("@/packages/expo-screen-orientation", () => ({
  OrientationLock: {},
}));

type Option = { label: string; onPress(): void };
let menus: { title?: string; options: Option[] }[] = [];
mock.module("@/components/PlatformDropdown", () => ({
  PlatformDropdown: ({ groups }: { groups: typeof menus }) => {
    menus = groups;
    return null;
  },
}));
let video: any;
mock.module("@/components/video-player/VideoPlayerView", () => ({
  VideoPlayerView: (props: object) => {
    video = props;
    return null;
  },
}));
mock.module("@/components/video-player/controls/Controls.tv", () => ({
  Controls: Nothing,
}));
const { default: IPhoneMenus } = await import(
  "@/components/video-player/controls/dropdown/DropdownView"
);
mock.module("@/components/video-player/controls/Controls", () => ({
  Controls: () => createElement(IPhoneMenus),
}));
const { default: Player } = await import("@/app/(auth)/player/direct-player");

const settle = () => act(() => new Promise<void>((done) => setTimeout(done)));
let screen: Awaited<ReturnType<typeof mount>>;
async function openPlayer(startMinute: number) {
  params = {
    itemId: MOVIE,
    audioIndex: "1",
    subtitleIndex: "-1",
    mediaSourceId: "source",
    bitrateValue: "",
    playbackPosition: `${startMinute * MINUTE}`,
  };
  opened = undefined;
  screen = await mount(
    createElement(
      Provider,
      { store: createStore() },
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(Player),
      ),
    ),
  );
  await settle();
  await act(async () => {
    video.onLoad();
    video.onTracksReady();
  });
  await settle();
}
const watchUntil = (minute: number) =>
  act(async () => {
    video.onPlaybackStateChange({ nativeEvent: { isPlaying: true } });
    video.onProgress({ nativeEvent: { position: minute * 60 } });
  });
const pick = (menu: string, label: string) =>
  act(async () => {
    menus
      .find(({ title }) => title === menu)!
      .options.find((option) => option.label === label)!
      .onPress();
  });
/** The minute the reloaded player starts at. */
const reopenedAt = () =>
  Number(opened?.searchParams.get("playbackPosition")) / MINUTE;

afterEach(() => screen.unmount());

test("another audio track continues from the current minute", async () => {
  await openPlayer(0);
  await watchUntil(15);
  await pick("player.menu.audio", "French");
  expect(opened?.searchParams.get("audioIndex")).toBe("2");
  expect(reopenedAt()).toBe(15);
});

test("another quality continues from the current minute", async () => {
  await openPlayer(0);
  await watchUntil(15.0123);
  await pick("player.menu.quality", "2 Mb/s");
  expect(opened?.searchParams.get("bitrateValue")).toBe("2000000");
  expect(reopenedAt()).toBeCloseTo(15.0123);
  // The reopened player ignores a position that isn't a whole number
  expect(reopenedAt() * MINUTE).toBeInteger();
});

test("another quality before the first picture keeps the resume point", async () => {
  await openPlayer(40);
  await pick("player.menu.quality", "2 Mb/s");
  expect(reopenedAt()).toBe(40);
});
