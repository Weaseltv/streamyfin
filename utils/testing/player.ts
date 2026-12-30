import { jest, mock } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import axios, { type InternalAxiosRequestConfig } from "axios";
import { atom, createStore, Provider } from "jotai";
import {
  act,
  createContext,
  createElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import type { DownloadedItem } from "@/providers/Downloads/types";
import { mount } from "./mount";

/**
 * The app's real player page with its real controls, on an Android phone. The
 * video itself, the phone and the server are stand-ins, and so is everything
 * that only draws.
 */
export const SECOND = 10_000_000;
const Shown = ({ children }: { children?: ReactNode }) => children ?? null;
const Nothing = () => null;

/** What the server knows, and what it heard: [event, item, source, second]. */
export const server = {
  episodes: [] as BaseItemDto[],
  reports: [] as [string, string, string, number][],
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
        const { ItemId, MediaSourceId, PositionTicks } = JSON.parse(
          config.data,
        );
        server.reports.push([
          event,
          ItemId,
          MediaSourceId,
          PositionTicks / SECOND,
        ]);
      }
      const item = server.episodes.find(({ Id }) => path.includes(Id!));
      return {
        data: path.endsWith("/PlaybackInfo")
          ? { PlaySessionId: `${item?.Id}`, MediaSources: item?.MediaSources }
          : path.endsWith("/Episodes")
            ? { Items: server.episodes }
            : (item ?? {}),
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    },
  }),
);

/** Where the app went: the page's own values change in place, or it closes. */
export const route = {
  params: {} as Record<string, string>,
  closed: false,
  /** Another player page in place of this one. */
  replaced: undefined as string | undefined,
  /** How often the page's own values changed. */
  changes: 0,
};
const readers = new Set<() => void>();
const router = {
  back: () => {
    route.closed = true;
  },
  replace: (href: string) => {
    route.replaced = href;
  },
  setParams: (next: Record<string, string>) => {
    route.params = { ...route.params, ...next };
    route.changes++;
    for (const read of readers) read();
  },
};

const phone = {
  OS: "android",
  isTV: false,
  select: (of: { android?: unknown; default?: unknown }) =>
    of.android ?? of.default,
};
mock.module("react-native", () => ({
  Alert: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  BackHandler: { addEventListener: () => ({ remove() {} }) },
  Linking: {},
  NativeModules: {},
  PixelRatio: { get: () => 3 },
  Platform: phone,
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
  TouchableOpacity: Shown,
  useWindowDimensions: () => ({ width: 800, height: 400 }),
  View: Shown,
}));

// Reanimated, on the JS thread: a value moves with the clock and tells the
// reactions that read it.
type Timing = { to: number; duration: number; done?: (end: boolean) => void };
const reactions = new Set<() => void>();
const changed = () => {
  for (const react of [...reactions]) react();
};
class SharedValue {
  private at: unknown;
  private run?: Timing & { from: number; start: number; timer: Timer };
  constructor(initial: unknown) {
    this.at = initial;
  }
  get value(): any {
    if (!this.run) return this.at;
    const { from, to, start, duration } = this.run;
    return from + (to - from) * Math.min(1, (Date.now() - start) / duration);
  }
  set value(next: any) {
    this.cancel();
    if (next?.duration === undefined) {
      this.at = next;
    } else {
      const { to, duration, done } = next as Timing;
      const timer = setTimeout(() => {
        this.at = to;
        this.run = undefined;
        done?.(true);
      }, duration);
      const from = this.at as number;
      this.run = { to, duration, done, from, start: Date.now(), timer };
    }
    changed();
  }
  cancel() {
    if (!this.run) return;
    const { done, timer } = this.run;
    clearTimeout(timer);
    this.at = this.value;
    this.run = undefined;
    done?.(false);
  }
  get = () => this.value;
  set = (next: unknown) => {
    this.value = next;
  };
}
mock.module("react-native-reanimated", () => ({
  default: { View: Shown },
  cancelAnimation: (value: SharedValue) => value.cancel(),
  Easing: { linear: 0, quad: 0, out: () => 0 },
  ReduceMotion: {},
  runOnJS: (fn: unknown) => fn,
  useAnimatedReaction: (
    prepare: () => unknown,
    react: (now: unknown, before: unknown) => void,
  ) => {
    const latest = useRef({ prepare, react });
    latest.current = { prepare, react };
    useEffect(() => {
      let before: unknown = null;
      const run = () => {
        const now = latest.current.prepare();
        const previous = before;
        before = now;
        latest.current.react(now, previous);
      };
      reactions.add(run);
      run();
      return () => void reactions.delete(run);
    }, []);
  },
  useAnimatedStyle: () => ({}),
  useSharedValue: (initial: unknown) => {
    const ref = useRef<SharedValue>(undefined);
    ref.current ??= new SharedValue(initial);
    return ref.current;
  },
  withTiming: (
    to: number,
    { duration = 300 }: { duration?: number } = {},
    done?: Timing["done"],
  ) => ({ to, duration, done }),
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
mock.module("expo-key-event", () => ({ useKeyEventListener() {} }));
mock.module("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async () => {},
  deactivateKeepAwake: async () => {},
}));
const navigation = { addListener: () => () => {} };
mock.module("expo-router", () => ({
  useFocusEffect() {},
  useLocalSearchParams: () =>
    useSyncExternalStore(
      (read) => {
        readers.add(read);
        return () => readers.delete(read);
      },
      () => route.params,
    ),
  useNavigation: () => navigation,
  useRouter: () => router,
}));
mock.module("expo-router/react-navigation", () => ({
  NavigationContext: createContext(undefined),
  StackActions: {},
}));
const translate = (key: string) => key;
mock.module("react-i18next", () => ({
  useTranslation: () => ({ t: translate }),
}));
const apiAtom = atom<unknown>(api);
const userAtom = atom<unknown>({ Id: "anna" });
mock.module("@/providers/JellyfinProvider", () => ({ apiAtom, userAtom }));
/** What is saved on the phone. */
export const downloaded: DownloadedItem[] = [];
const downloads = {
  getDownloadedItemById: (id: string) =>
    downloaded.find(({ item }) => item.Id === id),
  getDownloadedItems: () => downloaded,
  updateDownloadedItem: (id: string, next: DownloadedItem) => {
    downloaded[downloaded.findIndex(({ item }) => item.Id === id)] = next;
  },
};
mock.module("@/providers/DownloadProvider", () => ({
  useDownload: () => downloads,
  useDownloadActions: () => downloads,
}));
const inactivity = { pauseInactivityTimer() {}, resumeInactivityTimer() {} };
mock.module("@/providers/InactivityProvider", () => ({
  useInactivity: () => inactivity,
}));
mock.module("@/hooks/useNetworkStatus", () => ({
  useNetworkStatus: () => ({ isConnected: true }),
}));
const haptic = () => {};
mock.module("@/hooks/useHaptic", () => ({ useHaptic: () => haptic }));
const orientation = { lockOrientation() {}, unlockOrientation() {} };
mock.module("@/hooks/useOrientation", () => ({
  useOrientation: () => orientation,
}));
mock.module("@/utils/segments", () => ({ useSegments: () => ({}) }));
const trickplay = { calculateTrickplayUrl() {} };
mock.module("@/hooks/useTrickplay", () => ({ useTrickplay: () => trickplay }));
mock.module("@/hooks/useWebsockets", () => ({ useWebSocket() {} }));
mock.module("@/hooks/useControlsSafeAreaInsets", () => ({
  useControlsSafeAreaInsets: () => ({ bottom: 0, right: 0 }),
}));
mock.module("@/packages/expo-screen-orientation", () => ({
  OrientationLock: {},
}));
mock.module("@/components/BitrateSelector", () => ({
  BITRATES: [{ key: "Max", value: undefined }],
}));
mock.module("@/components/Button", () => ({ Button: Nothing }));
mock.module("@/components/Loader", () => ({ Loader: Nothing }));
mock.module("@/components/common/Text", () => ({ Text: Nothing }));

const CONTROLS = "@/components/video-player/controls";
mock.module(`${CONTROLS}/Controls.tv`, () => ({ Controls: Nothing }));
for (const part of [
  "android/AndroidBottomBar",
  "BottomControls",
  "CenterControls",
  "EpisodeList",
  "GestureOverlay",
  "HeaderControls",
  "TechnicalInfoOverlay",
])
  mock.module(`${CONTROLS}/${part}`, () => ({
    [part.split("/").pop()!]: Nothing,
  }));
mock.module(`${CONTROLS}/SkipButton`, () => ({ default: Nothing }));
mock.module(`${CONTROLS}/ContinueWatchingOverlay`, () => ({
  default: Nothing,
}));
mock.module(`${CONTROLS}/android/useRotatePlayer`, () => ({
  useRotatePlayer: () => () => {},
}));
mock.module(`${CONTROLS}/hooks/useRemoteControl`, () => ({
  useRemoteControl: () => ({
    remoteScrubProgress: useRef(new SharedValue(null)).current,
    isRemoteScrubbing: useRef(new SharedValue(false)).current,
  }),
}));

/** What the screen offers right now; undefined while it isn't shown. */
export const shown: { menus?: any; bar?: any; chrome?: any; video?: any } = {};
const show = (part: keyof typeof shown, props: object) => {
  shown[part] = props;
  useEffect(
    () => () => {
      shown[part] = undefined;
    },
    [part],
  );
};
mock.module(`${CONTROLS}/android/AndroidPlayerChrome`, () => ({
  AndroidPlayerChrome: (props: { bottomBar: { props: object } }) => {
    show("chrome", props);
    show("bar", props.bottomBar.props);
    return null;
  },
}));
mock.module(`${CONTROLS}/android/useAndroidPlayerMenus`, () => ({
  useAndroidPlayerMenus: (props: object) => {
    const { subtitleTracks, audioTracks } = useVideoContext();
    show("menus", { ...props, subtitleTracks, audioTracks });
  },
}));
/** What the video file itself has; the player reads its tracks from here. */
export const file = { subtitles: [] as object[], audio: [] as object[] };
const player = {
  destroy: async () => {},
  getAudioTracks: async () => file.audio,
  getSubtitleTracks: async () => file.subtitles,
};
mock.module("@/components/video-player/VideoPlayerView", () => ({
  VideoPlayerView: ({ ref, ...props }: { ref: RefObject<object> }) => {
    ref.current = player;
    show("video", props);
    return null;
  },
}));

const { useVideoContext } = await import(
  "@/components/video-player/controls/contexts/VideoContext"
);
const { default: Player } = await import("@/app/(auth)/player/direct-player");

/** An episode of the one series the server has. */
export const episode = (number: number, more: object = {}): BaseItemDto => {
  const Id = `${number}`.padStart(32, "0");
  return {
    Id,
    Type: "Episode",
    SeriesId: "f".repeat(32),
    IndexNumber: number,
    ParentIndexNumber: 1,
    RunTimeTicks: 1800 * SECOND,
    MediaSources: [
      {
        Id: `source ${number}`,
        TranscodingUrl: "/stream",
        MediaStreams: [{ Type: "Video", Index: 0 }],
      },
    ],
    ...more,
  };
};

/** Lets time pass, and what is due in it arrive. */
export const pass = (seconds: number) =>
  act(async () => {
    for (let step = 0; step < 100; step++) {
      jest.advanceTimersByTime(seconds * 10);
      for (let i = 0; i < 20; i++) await null;
    }
  });
/** Something the viewer does with a control on screen. */
export const tap = (use: () => void) => act(async () => use());
export const fromVideo = (event: string, nativeEvent: object = {}) =>
  act(async () => shown.video[event]({ nativeEvent }));
/** The video opens and plays; it says so itself. */
export const startVideo = async () => {
  await fromVideo("onLoad");
  await fromVideo("onTracksReady");
  await fromVideo("onPlaybackStateChange", { isPlaying: true });
};
export const watchUntil = (position: number) =>
  fromVideo("onProgress", { position });

/** Opens the player on an episode. Close it with `closePlayer`. */
export async function openPlayer(item: BaseItemDto, params: object = {}) {
  jest.useFakeTimers();
  Object.assign(server, { reports: [] });
  Object.assign(route, {
    closed: false,
    replaced: undefined,
    changes: 0,
    params: {
      itemId: item.Id,
      audioIndex: "",
      subtitleIndex: "-1",
      mediaSourceId: item.MediaSources?.[0].Id,
      bitrateValue: "",
      playbackPosition: "0",
      ...params,
    },
  });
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
  await pass(1);
  await startVideo();
}
let screen: Awaited<ReturnType<typeof mount>>;
export async function closePlayer() {
  await screen.unmount();
  downloaded.length = 0;
  jest.useRealTimers();
}
