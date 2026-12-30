import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { atom, Provider } from "jotai";
import { mount } from "@/utils/testing/mount";

mock.module("react-native", () => ({
  Platform: { OS: "ios", isTV: false },
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove() {} }),
  },
  InteractionManager: { runAfterInteractions: (run: () => void) => run() },
}));
mock.module("@react-native-community/netinfo", () => ({
  default: { addEventListener: () => () => {} },
}));
mock.module("expo-localization", () => ({ getLocales: () => [] }));
mock.module("@/utils/log", () => ({
  writeErrorLog() {},
  writeInfoLog() {},
}));
const saved = new Map<string, string>();
mock.module("@/utils/mmkv", () => ({
  storage: {
    getString: (key: string) => saved.get(key),
    set: (key: string, value: string) => void saved.set(key, value),
    remove: (key: string) => void saved.delete(key),
    getAllKeys: () => [...saved.keys()],
  },
}));
const server = "https://requests.example";
mock.module("@/utils/atoms/settings", () => ({ useSetting: () => server }));
mock.module("@/hooks/useWeaselSeerrAutoConnect", () => ({
  requestSilentReconnect() {},
}));
mock.module("@/providers/RequestLiveController", () => ({
  currentProgressTransport: () => null,
  LIVE_FORGET_EVENT: "forget",
}));
const anna = "0123456789abcdef0123456789abcdef";
mock.module("@/providers/JellyfinProvider", () => ({
  apiAtom: atom({ basePath: "https://tv.example", accessToken: "token" }),
  userAtom: atom({ Id: anna }),
}));

const me = { id: 5 };
const movie = (id: number) => ({
  id,
  type: "movie",
  status: 1,
  requestedBy: me,
  media: { tmdbId: id, status: 2 },
});
const show = {
  ...movie(2),
  type: "tv",
  media: { tmdbId: 2, status: 3, seasons: [] },
};
/** What the request server has. */
let requests: { id: number }[] = [];
/** Holds the show's details back, which keeps a list read open. */
let details: Promise<void> | undefined;
let reads = 0;
const client = {
  authMe: async () => ({ id: me.id, jellyfinUserId: anna }),
  ownRequests: async () => {
    reads++;
    return { results: [...requests], pageInfo: { page: 1, pages: 1 } };
  },
  getRequest: async () => {
    await details;
    return show;
  },
  deleteRequestStatus: async (id: number) => {
    requests = requests.filter((request) => request.id !== id);
    return 204;
  },
  movieDetails: async () => null,
  tvDetails: async () => null,
};
mock.module("@/hooks/useJellyseerr", () => ({
  jellyseerrApiAtom: atom(client),
  jellyseerrUserAtom: atom(me),
}));

const { store } = await import("@/utils/store");
const { eventBus } = await import("@/utils/eventBus");
const { emptyQueueState, requestQueueAtom } = await import(
  "@/utils/atoms/requestStatus"
);
const { confirmRequestPolicy } = await import("@/utils/atoms/requestPolicy");
const { RequestStatusCoordinator, requestScopeBridge, WAKE_REQUEST_SYNC } =
  await import("@/providers/RequestStatusCoordinator");

const until = async (ready: () => boolean) => {
  for (let i = 0; i < 400 && !ready(); i++) await Bun.sleep(5);
  expect(ready()).toBe(true);
};
const onScreen = () =>
  store
    .get(requestQueueAtom)
    .items.map(({ request }) => request.id)
    .sort();
/** What the next start of the app shows first. */
const kept = () =>
  [...saved]
    .filter(([key]) => key.startsWith("request_queue_snapshot"))
    .flatMap(([, value]) => JSON.parse(value).items)
    .map(({ request }) => request.id)
    .sort();

let app: Awaited<ReturnType<typeof mount>>;
afterEach(async () => {
  await app.unmount();
  store.set(requestQueueAtom, emptyQueueState());
});
let finishRead = () => {};
beforeEach(async () => {
  saved.clear();
  details = undefined;
  requests = [movie(1), show];
  confirmRequestPolicy("https://tv.example", "token", {
    Id: anna,
    Policy: {},
  } as Parameters<typeof confirmRequestPolicy>[2]);
  app = await mount(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <RequestStatusCoordinator />
      </QueryClientProvider>
    </Provider>,
  );
  // The changes from here on come from the server's answers.
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  eventBus.emit(WAKE_REQUEST_SYNC);
  await until(() => onScreen().length === 2);

  // The next read has the list and waits for the show's details.
  await until(() => !store.get(requestQueueAtom).loading);
  const before = reads;
  details = new Promise((done) => {
    finishRead = done;
  });
  eventBus.emit(WAKE_REQUEST_SYNC);
  await until(() => reads > before);
});
afterAll(() => mock.restore());

/** The read ends; the one after it, which would put things right, never does. */
const endRead = async () => {
  const settled = store.get(requestQueueAtom).lastSyncSettledAt;
  const finish = finishRead;
  details = new Promise(() => {});
  finish();
  await until(() => store.get(requestQueueAtom).lastSyncSettledAt !== settled);
};

test("a request cancelled during a read of the list stays gone", async () => {
  expect(await requestScopeBridge()?.cancel(1)).toBeNull();
  expect(onScreen()).toEqual([2]);
  await endRead();
  expect(onScreen()).toEqual([2]);
  expect(kept()).toEqual([2]);
});

test("a request made during a read of the list stays", async () => {
  requests.push(movie(3));
  type Own = Parameters<
    NonNullable<ReturnType<typeof requestScopeBridge>>["seed"]
  >[0];
  requestScopeBridge()?.seed(movie(3) as unknown as Own);
  expect(onScreen()).toEqual([1, 2, 3]);
  await endRead();
  expect(onScreen()).toEqual([1, 2, 3]);
  expect(kept()).toEqual([1, 2, 3]);
});
