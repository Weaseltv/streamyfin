import { afterAll, expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import axios from "axios";
import { Provider } from "jotai";
import { act, createElement } from "react";
import { mount } from "./testing/mount";

const ANNA = "0123456789abcdef0123456789abcdef";
const SERVER = "https://media.test";
const account = { userId: ANNA, username: "Anna", securityType: "none" };
/** A phone with one signed-in adult. */
const saved = new Map<string, string>([
  ["deviceId", "phone"],
  ["serverUrl", SERVER],
  ["token", "token"],
  ["user", JSON.stringify({ Id: ANNA, Name: "Anna", Policy: {} })],
  [
    "previousServers",
    JSON.stringify([
      {
        address: SERVER,
        accounts: [{ ...account, ceiling: null, hasAccountPin: false }],
      },
    ]),
  ],
]);
let unreadable = "";
const read = (key: string) => {
  if (key === unreadable) throw new Error(`cannot read ${key}`);
  return saved.get(key);
};
mock.module("react-native-mmkv", () => ({
  createMMKV: () => ({
    getString: read,
    getNumber: read,
    getBoolean: read,
    contains: (key: string) => saved.has(key),
    set: (key: string, value: string) => saved.set(key, value),
    get: read,
    setAny() {},
    remove: (key: string) => saved.delete(key),
    getAllKeys: () => [...saved.keys()],
  }),
}));
mock.module("react-native", () => ({
  AppState: { addEventListener: () => ({ remove() {} }) },
  InteractionManager: { runAfterInteractions: () => ({ cancel() {} }) },
  NativeModules: {},
  Platform: {
    OS: "android",
    isTV: false,
    select: (of: { android?: unknown }) => of.android,
  },
}));
mock.module("expo", () => ({ requireOptionalNativeModule: () => null }));
mock.module("expo-secure-store", () => ({
  getItem: () => null,
  getItemAsync: async () => null,
}));
mock.module("expo-crypto", () => ({ randomUUID: () => "new" }));
mock.module("expo/fetch", () => ({}));
mock.module("expo-local-authentication", () => ({}));
mock.module("expo-router", () => ({
  router: {},
  useRouter: () => ({}),
  useSegments: () => [],
}));
mock.module("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
mock.module("react-native-device-info", () => ({}));
mock.module("sonner-native", () => ({ toast: {} }));
mock.module("@/hooks/useAppRouter", () => ({
  default: () => ({ replace() {} }),
}));
mock.module("@/components/BitrateSelector", () => ({ BITRATES: [{}] }));
mock.module("@/modules", () => ({}));
mock.module("@/packages/expo-screen-orientation", () => ({
  OrientationLock: {},
}));
mock.module("@/utils/version", () => ({ APP_VERSION: "1" }));
let splash = "up";
mock.module("expo-splash-screen", () => ({
  hide: () => {
    splash = "gone";
  },
}));
// No server answers: the saved sign-in has to do.
const { adapter } = axios.defaults;
axios.defaults.adapter = async () => {
  throw new axios.AxiosError("offline");
};
afterAll(() => {
  axios.defaults.adapter = adapter;
});

/** Starts the app while the phone's storage can't read one value. */
async function start(broken: string) {
  unreadable = broken;
  splash = "up";
  const { JellyfinProvider, userAtom } = await import(
    `../providers/JellyfinProvider.tsx?${broken}`
  );
  const { store } = await import("@/utils/store");
  const app = await mount(
    createElement(
      Provider,
      { store },
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(JellyfinProvider),
      ),
    ),
  );
  await act(() => new Promise<void>((done) => setTimeout(done, 20)));
  const user = store.get(userAtom) as { Name?: string } | null;
  await app.unmount();
  return { splash, user: user?.Name };
}

test("the phone's name can't be read: the app opens, still signed in", async () => {
  expect(await start("cachedDeviceName")).toEqual({
    splash: "gone",
    user: "Anna",
  });
});

test("the phone's id can't be read: the start screen still goes away", async () => {
  expect((await start("deviceId")).splash).toBe("gone");
});
