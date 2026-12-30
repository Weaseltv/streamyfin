import { expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { atom, Provider } from "jotai";
import { act, createElement, type ReactNode } from "react";
import { mount } from "@/utils/testing/mount";

const ANNA = "0123456789abcdef0123456789abcdef";
const SERVER = "https://media.test";
const Shown = ({ children }: { children?: ReactNode }) => children;
const Nothing = () => null;

/** What the website was asked to do with this phone. */
let calls: string[] = [];
mock.module("expo/fetch", () => ({
  fetch: async (_url: string, { method }: { method: string }) => {
    calls.push(method);
    return { status: 204, headers: new Headers() };
  },
}));
mock.module("expo-notifications", () => ({
  getPermissionsAsync: async () => ({ status: "granted" }),
  getPresentedNotificationsAsync: async () => [],
}));

const saved = new Map<string, unknown>([["serverUrl", SERVER]]);
const read = (key: string) => saved.get(key);
mock.module("react-native-mmkv", () => ({
  createMMKV: () => ({
    getString: read,
    getNumber: read,
    getBoolean: read,
    set: (key: string, value: unknown) => saved.set(key, value),
    get: read,
    setAny() {},
    remove: (key: string) => saved.delete(key),
  }),
}));
mock.module("react-native", () => ({
  AppState: { addEventListener: () => ({ remove() {} }) },
  InteractionManager: {
    runAfterInteractions: (task: () => void) => {
      task();
      return { cancel() {} };
    },
  },
  NativeModules: {},
  Platform: {
    OS: "android",
    isTV: false,
    select: (of: { android?: unknown }) => of.android,
  },
}));
mock.module("expo", () => ({ requireOptionalNativeModule: () => null }));
mock.module("expo-secure-store", () => ({}));
mock.module("expo-crypto", () => ({ randomUUID: () => "phone" }));
mock.module("expo-router", () => ({
  useFocusEffect() {},
  useRouter: () => ({}),
}));
mock.module("sonner-native", () => ({ toast: {} }));
mock.module("@/constants/DefaultServer", () => ({
  DEFAULT_SERVER_URL: SERVER,
}));
const apiAtom = atom<unknown>({ basePath: SERVER, accessToken: "token" });
const userAtom = atom<unknown>({ Id: ANNA });
mock.module("@/providers/JellyfinProvider", () => ({ apiAtom, userAtom }));
mock.module("@/providers/OfflineModeProvider", () => ({
  useOfflineMode: () => true,
}));
mock.module("@/providers/RequestStatusCoordinator", () => ({}));
mock.module("@/hooks/useAppRouter", () => ({ default: () => ({}) }));
mock.module("@/hooks/useJellyseerr", () => ({
  jellyseerrUserAtom: atom(null),
}));
mock.module("@/components/BitrateSelector", () => ({ BITRATES: [{}] }));
mock.module("@/packages/expo-screen-orientation", () => ({
  OrientationLock: {},
}));
mock.module("@/utils/version", () => ({ APP_VERSION: "1" }));
mock.module("@/utils/navTiming", () => ({
  markNavStart() {},
  useNavTimingStage() {},
}));
mock.module("@/utils/idleModuleWarm", () => ({}));

let notifications: { value: boolean; onValueChange(on: boolean): void };
mock.module("@/components/common/SettingSwitch", () => ({
  SettingSwitch: (props: typeof notifications) => {
    notifications = props;
    return null;
  },
}));
mock.module("@/components/list/ListGroup", () => ({ ListGroup: Shown }));
mock.module("@/components/list/ListItem", () => ({ ListItem: Shown }));
mock.module("@/components/settings/SettingsLook", () => ({
  SettingsScrollPage: Shown,
}));
for (const part of [
  "AppLanguageSelector",
  "QuickConnect",
  "SettingsStatusCard",
  "StorageSettings",
  "UserGuideSection",
  "UserInfo",
])
  mock.module(`@/components/settings/${part}`, () => ({ [part]: Nothing }));
globalThis.requestAnimationFrame ??= (frame) =>
  setTimeout(() => frame(0)) as unknown as number;

test("the Request notifications switch signs this phone off and on again", async () => {
  const { store } = await import("@/utils/store");
  const { confirmRequestPolicy } = await import("@/utils/atoms/requestPolicy");
  const { expoPushTokenAtom } = await import("@/utils/atoms/requestPush");
  const { startupReadySessionAtom, startupSessionKey } = await import(
    "@/utils/atoms/startupReady"
  );
  const { RequestPushController } = await import(
    "@/providers/RequestPushController"
  );
  const { default: Settings } = await import(
    "@/app/(auth)/(tabs)/(home)/settings"
  );
  confirmRequestPolicy(SERVER, "token", { Id: ANNA, Policy: {} as never });
  store.set(expoPushTokenAtom, "ExponentPushToken[phone]");
  store.set(startupReadySessionAtom, startupSessionKey(SERVER, ANNA));

  const settle = () =>
    act(() => new Promise<void>((done) => setTimeout(done, 5)));
  const flip = async (on: boolean) => {
    calls = [];
    await act(async () => notifications.onValueChange(on));
    await settle();
    expect(notifications.value).toBe(on);
    return calls;
  };
  const app = await mount(
    createElement(
      Provider,
      { store },
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(RequestPushController),
        createElement(Settings),
      ),
    ),
  );
  try {
    await settle();
    expect(calls).toEqual(["POST"]);
    expect(await flip(false)).toEqual(["DELETE"]);
    expect(await flip(true)).toEqual(["POST"]);
  } finally {
    await app.unmount();
  }
});
