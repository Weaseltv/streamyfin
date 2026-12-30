import { afterEach, expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { atom, createStore, Provider } from "jotai";
import { act, createElement } from "react";
import { mount } from "./testing/mount";

const HOME = "http://192.168.0.2:8096";
const AWAY = "https://server.test";
const apiAtom = atom<{ basePath: string }>({ basePath: HOME });
mock.module("@/providers/JellyfinProvider", () => ({
  apiAtom,
  getInflightServerValidation: () => undefined,
  wasServerRecentlyConfirmed: () => false,
}));
mock.module("@/utils/customHeaders", () => ({
  customHeadersVersionAtom: atom(0),
  getJellyfinHeaders: () => ({}),
}));
mock.module("@react-native-community/netinfo", () => ({
  default: {
    addEventListener: (hear: (state: object) => void) => {
      hear({ isConnected: true });
      return () => {};
    },
    fetch: async () => ({ isConnected: true }),
  },
}));
/** Each server's answer, given when the test says so. */
const answers: Record<string, (status: string) => Promise<void>> = {};
mock.module("@/utils/serverUrl/probes/jellyfin", () => ({
  jellyfinProbe: (url: string) =>
    new Promise((done) => {
      answers[url] = (status) => act(async () => done({ status }));
    }),
}));
const { NetworkStatusProvider, useNetworkStatus } = await import(
  "@/providers/NetworkStatusProvider"
);

let reachable: boolean | null;
const Reader = () => {
  reachable = useNetworkStatus().serverConnected;
  return null;
};
let app: Awaited<ReturnType<typeof mount>>;
afterEach(() => app.unmount());

test("the old address's late answer says nothing about the new one", async () => {
  const store = createStore();
  app = await mount(
    createElement(
      Provider,
      { store },
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(NetworkStatusProvider, null, createElement(Reader)),
      ),
    ),
  );
  await act(async () => store.set(apiAtom, { basePath: AWAY }));
  await answers[AWAY]("ok");
  expect(reachable).toBe(true);
  await answers[HOME]("unreachable");
  expect(reachable).toBe(true);
});
