import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { atom } from "jotai";
import { act, createElement } from "react";
import { mount } from "./testing/mount";

let appState: (state: string) => void;
mock.module("react-native", () => ({
  AppState: {
    addEventListener: (_: string, hear: typeof appState) => {
      appState = hear;
      return { remove() {} };
    },
  },
  Platform: { OS: "ios", isTV: true },
}));
const apiAtom = atom<unknown>({
  basePath: "https://server.test",
  accessToken: "token",
});
const userAtom = atom<unknown>({ Id: "anna" });
mock.module("@/providers/JellyfinProvider", () => ({ apiAtom, userAtom }));
mock.module("@/providers/NetworkStatusProvider", () => ({
  useNetworkStatus: () => ({ isConnected: true }),
}));
mock.module("@jellyfin/sdk/lib/utils/api", () => ({
  getSessionApi: () => ({ postFullCapabilities: async () => {} }),
}));
mock.module("@/utils/customHeaders", () => ({
  getJellyfinHeaders: () => ({}),
  hasHeaders: () => false,
}));
mock.module("@/utils/device", () => ({ getOrSetDeviceId: () => "phone" }));

/** The phone's sockets, newest last. */
let sockets: Socket[] = [];
class Socket {
  static OPEN = 1;
  readyState = 0;
  onopen = () => {};
  onclose = () => {};
  onerror = () => {};
  constructor() {
    sockets.push(this);
  }
  send() {}
  /** Closing is only confirmed a moment later. */
  close() {
    if (this.readyState < 2) setTimeout(() => this.ends(), 10);
    this.readyState = 2;
  }
  opens() {
    this.readyState = 1;
    this.onopen();
  }
  ends() {
    this.readyState = 3;
    this.onclose();
  }
}
const real = globalThis.WebSocket;
const { useWebSocketContext, WebSocketProvider } = await import(
  "@/providers/WebSocketProvider"
);
let connected = false;
const Reader = () => {
  connected = useWebSocketContext().isConnected;
  return null;
};

const pass = (seconds: number) =>
  act(async () => void jest.advanceTimersByTime(seconds * 1000));
let app: Awaited<ReturnType<typeof mount>>;
beforeEach(async () => {
  sockets = [];
  jest.useFakeTimers();
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  app = await mount(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(WebSocketProvider, null, createElement(Reader)),
    ),
  );
  await act(async () => sockets[0].opens());
});
afterEach(async () => {
  await app.unmount();
  globalThis.WebSocket = real;
  jest.useRealTimers();
});

test("the app connects again after the server closes the connection", async () => {
  expect(connected).toBe(true);
  await act(async () => sockets[0].ends());
  expect(connected).toBe(false);
  await pass(60);
  expect(sockets).toHaveLength(2);
  await act(async () => sockets[1].opens());
  expect(connected).toBe(true);
});

test("one failure is one new connection", async () => {
  await act(async () => {
    sockets[0].onerror();
    sockets[0].ends();
  });
  await pass(60);
  expect(sockets).toHaveLength(2);
});

test("in the background the app stays disconnected", async () => {
  await act(async () => appState("background"));
  await pass(60);
  expect(sockets).toHaveLength(1);
  await act(async () => appState("active"));
  expect(sockets).toHaveLength(2);
  await act(async () => sockets[1].opens());
  await pass(60);
  expect(sockets).toHaveLength(2);
  expect(connected).toBe(true);
});
