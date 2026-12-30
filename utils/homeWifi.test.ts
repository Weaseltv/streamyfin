import { afterEach, expect, mock, test } from "bun:test";
import { act, createElement } from "react";
import { mount } from "./testing/mount";

const listeners: Record<string, (event: any) => void> = {};
const listen = (to: string) => (hear: (event: any) => void) => {
  listeners[to] = hear;
  return () => {};
};
mock.module("react-native", () => ({
  AppState: {
    addEventListener: (_: string, hear: (event: string) => void) => {
      listeners.app = hear;
      return { remove() {} };
    },
  },
  Platform: { OS: "ios", isTV: false },
}));
mock.module("@react-native-community/netinfo", () => ({
  default: { addEventListener: listen("network") },
}));
const Granted = { status: "granted" };
mock.module("expo-location", () => ({
  PermissionStatus: { GRANTED: "granted" },
  getForegroundPermissionsAsync: async () => Granted,
}));
mock.module("@/utils/mmkv", () => ({
  storage: { addOnValueChangedListener: () => ({ remove() {} }) },
}));
mock.module("@/utils/secureCredentials", () => ({
  getPreviousServers: () => [{ localNetworkConfig: { enabled: true } }],
}));
/** The phone's answers about its Wi-Fi, each given when the test says so. */
let answers: ((ssid: string) => Promise<void>)[] = [];
mock.module("@/modules/wifi-ssid", () => ({
  getSSID: () =>
    new Promise((done) => {
      answers.push((ssid) =>
        act(async () => done({ ssid, connectedToWifi: true })),
      );
    }),
}));
const { useWifiSsid, WifiSsidProvider } = await import(
  "@/providers/WifiSsidProvider"
);

let wifi: ReturnType<typeof useWifiSsid>;
const Reader = () => {
  wifi = useWifiSsid();
  return null;
};
let app: Awaited<ReturnType<typeof mount>>;
const open = async () => {
  answers = [];
  app = await mount(
    createElement(WifiSsidProvider, null, createElement(Reader)),
  );
};
afterEach(() => app.unmount());

test("leaving home counts, even while the phone still looks up the Wi-Fi", async () => {
  await open();
  const [home] = answers;
  await act(async () => listeners.network({ type: "cellular" }));
  await home("Home");
  expect(wifi.ssid).toBeNull();
  expect(wifi.connectedToWifi).toBe(false);
});

test("the newest Wi-Fi counts when answers cross", async () => {
  await open();
  await act(async () => listeners.network({ type: "wifi" }));
  const [home, cafe] = answers;
  await cafe("Café");
  await home("Home");
  expect(wifi.ssid).toBe("Café");
});
