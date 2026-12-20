import { afterEach, describe, expect, test } from "bun:test";
import { dehydrate, QueryClient } from "@tanstack/query-core";
import type { PersistedClient } from "@tanstack/react-query-persist-client";
import {
  createOfflinePersister,
  isOfflineCatalogKey,
  OFFLINE_CACHE_KEY,
  OFFLINE_CACHE_LIMITS,
  offlineCacheBootKey,
  offlineCacheKeyForScope,
  offlineCacheScope,
  offlineCacheWarmKey,
  serializeOfflineCache,
  serializeOfflineCacheTiers,
  shouldDehydrateOfflineQuery,
  shouldMarkOfflineCacheDirty,
} from "./offlinePersistence";

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers) dispose();
  disposers.length = 0;
});
const snapshot = (
  entries: { key: unknown[]; data: unknown; updatedAt?: number }[],
) => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
  for (const entry of entries)
    client.setQueryData(entry.key, entry.data, {
      updatedAt: entry.updatedAt ?? Date.now(),
    });
  return {
    timestamp: Date.now(),
    buster: "",
    clientState: dehydrate(client),
  } satisfies PersistedClient;
};
const fakeStorage = () => {
  const values = new Map<string, string>([
    ["download-records", "authoritative"],
  ]);
  let writes = 0;
  return {
    values,
    get writes() {
      return writes;
    },
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes++;
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
};
const makePersister = (
  storage: ReturnType<typeof fakeStorage>,
  options: Parameters<typeof createOfflinePersister>[1] = {},
) => {
  const persister = createOfflinePersister(storage, options);
  disposers.push(persister.dispose);
  return persister;
};
const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const gate = () => {
  const listeners = new Set<(held: boolean) => void>();
  return {
    isHeld: false,
    subscribeHold(listener: (held: boolean) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(held: boolean) {
      this.isHeld = held;
      for (const listener of listeners) listener(held);
    },
  };
};

describe("bounded offline snapshot", () => {
  test("keeps a contiguous page prefix without mutating the live cache", () => {
    const data = {
      pages: [{ Items: [1, 2] }, { Items: [3, 4] }, { Items: [5, 6] }],
      pageParams: [0, 2, 4],
    };
    const client = snapshot([{ key: ["actor", "movies", "p1"], data }]);
    const saved = JSON.parse(serializeOfflineCache(client)!);
    expect(saved.clientState.queries[0].state.data).toEqual({
      pages: data.pages.slice(0, 2),
      pageParams: [0, 2],
    });
    expect(data.pages).toHaveLength(3);
    expect(client.clientState.queries[0].state.data).toBe(data);
  });
  test("a library grid saves its first page only, and skips alphabet indices and letter jumps", () => {
    const data = {
      pages: [{ Items: [1, 2] }, { Items: [3, 4] }, { Items: [5, 6] }],
      pageParams: [0, 2, 4],
    };
    const gridKey = (jumpStart: number) => [
      "library-items",
      "standup",
      "https://server",
      "user",
      [],
      [],
      [],
      ["SortName"],
      ["Ascending"],
      [],
      "",
      jumpStart,
      24,
      null,
    ];
    const alphabetKey = ["library-items", "standup", "alphabet", "sig"];
    const client = snapshot([
      { key: gridKey(0), data },
      { key: gridKey(72), data },
      { key: alphabetKey, data: { entries: [], totalCount: 100 } },
    ]);
    const saved = JSON.parse(serializeOfflineCache(client)!);
    expect(saved.clientState.queries).toHaveLength(1);
    expect(saved.clientState.queries[0].queryKey[11]).toBe(0);
    expect(saved.clientState.queries[0].state.data).toEqual({
      pages: data.pages.slice(0, 1),
      pageParams: [0],
    });
    expect(data.pages).toHaveLength(3);

    const live = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    live.setQueryData(alphabetKey, { entries: [], totalCount: 100 });
    live.setQueryData(gridKey(72), data);
    live.setQueryData(gridKey(0), data);
    const alphaQuery = live.getQueryCache().find({ queryKey: alphabetKey })!;
    const jumpQuery = live.getQueryCache().find({ queryKey: gridKey(72) })!;
    const landingQuery = live.getQueryCache().find({ queryKey: gridKey(0) })!;
    expect(shouldDehydrateOfflineQuery(alphaQuery)).toBe(false);
    expect(shouldDehydrateOfflineQuery(jumpQuery)).toBe(false);
    expect(shouldDehydrateOfflineQuery(landingQuery)).toBe(true);
    expect(
      shouldMarkOfflineCacheDirty({ type: "added", query: alphaQuery }),
    ).toBe(false);
    expect(
      shouldMarkOfflineCacheDirty({ type: "added", query: jumpQuery }),
    ).toBe(false);
    expect(
      shouldMarkOfflineCacheDirty({ type: "added", query: landingQuery }),
    ).toBe(true);
    live.clear();
  });
  test("a collection grid saves its first page only, and never one opened at a letter", () => {
    const data = {
      pages: [{ Items: [1, 2] }, { Items: [3, 4] }, { Items: [5, 6] }],
      pageParams: [0, 2, 4],
    };
    const key = (start: number) => [
      "collection-items",
      "server",
      "user",
      "prime",
      true,
      "All",
      [],
      [],
      [],
      ["PremiereDate"],
      ["Descending"],
      start,
    ];
    const client = snapshot([
      { key: key(0), data },
      { key: key(300), data },
    ]);
    const saved = JSON.parse(serializeOfflineCache(client)!);
    expect(saved.clientState.queries).toHaveLength(1);
    expect(saved.clientState.queries[0].queryKey.at(-1)).toBe(0);
    expect(saved.clientState.queries[0].state.data).toEqual({
      pages: data.pages.slice(0, 1),
      pageParams: [0],
    });
    expect(data.pages).toHaveLength(3);
  });
  test("allowlist excludes live services, session polling and whole-series summaries", () => {
    const client = snapshot(
      [
        "item",
        "home",
        "search",
        "allSessions",
        "streamystats",
        "jellyseerr",
        "AllEpisodes",
        "unreviewed-root",
      ].map((root) => ({ key: [root, "id"], data: [] })),
    );
    const saved = JSON.parse(serializeOfflineCache(client)!);
    expect(
      saved.clientState.queries
        .map((query: { queryKey: string[] }) => query.queryKey[0])
        .sort(),
    ).toEqual(["home", "item"]);
  });
  test("caps total characters, query count and retention", () => {
    const entries = Array.from({ length: 80 }, (_, i) => ({
      key: ["item", String(i)],
      data: { Id: i, padding: "x".repeat(35000) },
    }));
    entries.push({
      key: ["item", "too-large"],
      data: { Id: 100, padding: "x".repeat(1_100_000) },
    });
    const client = snapshot([
      ...entries,
      {
        key: ["item", "expired"],
        data: 1,
        updatedAt: Date.now() - OFFLINE_CACHE_LIMITS.ageMs - 100,
      },
    ]);
    const value = serializeOfflineCache(client)!;
    expect(value.length).toBeLessThanOrEqual(OFFLINE_CACHE_LIMITS.characters);
    const saved = JSON.parse(value);
    expect(saved.clientState.queries.length).toBeLessThanOrEqual(
      OFFLINE_CACHE_LIMITS.queries,
    );
    expect(
      saved.clientState.queries.some((query: { queryKey: string[] }) =>
        ["too-large", "expired"].includes(query.queryKey[1]),
      ),
    ).toBe(false);
  });
  test("does not truncate a season or album array", () => {
    const seasons = Array.from({ length: 80 }, (_, i) => ({ Id: i }));
    const saved = JSON.parse(
      serializeOfflineCache(
        snapshot([{ key: ["seasons", "show"], data: seasons }]),
      )!,
    );
    expect(saved.clientState.queries[0].state.data).toEqual(seasons);
  });
  test("migrates an old large cache and preserves paused mutations", () => {
    const storage = fakeStorage();
    const client = snapshot(
      Array.from({ length: 50 }, (_, i) => ({
        key: ["item", String(i)],
        data: "x".repeat(25000),
      })),
    );
    client.clientState.mutations = [
      {
        mutationKey: ["favorite"],
        state: {
          isPaused: true,
          status: "pending",
          variables: { itemId: "one" },
        },
      } as PersistedClient["clientState"]["mutations"][number],
    ];
    storage.values.set(OFFLINE_CACHE_KEY, JSON.stringify(client));
    const persister = makePersister(storage);
    const restored = persister.restoreClient() as PersistedClient;
    expect(OFFLINE_CACHE_LIMITS.queries).toBe(80);
    expect(OFFLINE_CACHE_LIMITS.characters).toBe(1_000_000);
    expect(restored.clientState.queries.length).toBeLessThanOrEqual(
      OFFLINE_CACHE_LIMITS.queries,
    );
    expect(restored.clientState.mutations).toEqual(
      client.clientState.mutations,
    );
    expect(storage.values.get("download-records")).toBe("authoritative");
  });
});

describe("what is saved first when the cache is over a limit", () => {
  const now = Date.now();
  const HOUR = 60 * 60 * 1000;
  // What Home opens on. Unchanged: always first.
  const top = [
    ["home", "continueAndNextUp"],
    ["home", "resumeItems"],
    ["home", "nextUp-all"],
    ["home", "userViews", "user"],
  ];
  // The rest of the phone's Home.
  const rows = [
    ["home", "recentlyAdded", "movies", "server", "user", "library-1"],
    ["home", "recentlyAdded", "tvshows", "server", "user", "library-2"],
    ["home", "justwatch", "trending_movies", "server", "user"],
    ["home", "justwatch", "trending_shows", "server", "user"],
    ["home", "justwatch", "recently_released", "server", "user"],
    ["home", "justwatch", "movie_roulette", "server", "user"],
    ["home", "streaming", "server", "user"],
    ["home", "nextUpDismissals", "server", "user"],
  ];
  /** Home was loaded two hours ago; every title below was visited since. */
  const home = (keys: string[][], characters = 10) =>
    keys.map((key) => ({
      key,
      data: { padding: "x".repeat(characters) },
      updatedAt: now - 2 * HOUR,
    }));
  /** Title pages and series pages, number 0 the most recent visit. */
  const visited = (count: number, characters = 10) =>
    Array.from({ length: count }, (_, i) => ({
      key: i % 2 ? ["series", `visit-${i}`] : ["item", `visit-${i}`],
      data: { Id: `visit-${i}`, padding: "x".repeat(characters) },
      updatedAt: now - i * 1000,
    }));
  const savedKeys = (value: string | undefined): string[][] =>
    JSON.parse(value!).clientState.queries.map(
      (query: { queryKey: string[] }) => query.queryKey,
    );
  const visits = (keys: string[][]) =>
    keys
      .filter((key) => key[0] === "item" || key[0] === "series")
      .map((key) => Number(key[1].replace("visit-", "")));
  const homeRows = (keys: string[][]) =>
    keys.filter(
      (key) => key[0] === "home" && rows.some((row) => row[1] === key[1]),
    );
  const upTo = (count: number) => Array.from({ length: count }, (_, i) => i);

  test("query limit: all of Home, then the most recent visited titles", () => {
    const client = snapshot([
      ...visited(85),
      { key: ["library-items", "movies"], data: [], updatedAt: now },
      ...home(rows),
      ...home(top),
    ]);
    const keys = savedKeys(serializeOfflineCache(client, now));
    expect(keys).toHaveLength(OFFLINE_CACHE_LIMITS.queries);
    // The top rank is where it was: first, whatever its age
    expect(keys.slice(0, top.length).map((key) => key[1])).toEqual(
      expect.arrayContaining(top.map((key) => key[1])),
    );
    // Every other Home row is saved, although each is older than any visit
    expect(homeRows(keys)).toHaveLength(rows.length);
    // The rest are the most recent visits, with no gap
    const room = OFFLINE_CACHE_LIMITS.queries - top.length - rows.length;
    expect(visits(keys)).toEqual(upTo(room));
    expect(keys.some((key) => key[0] === "library-items")).toBe(false);
  });
  test("query limit: the cost is one of the oldest visited titles for each Home row", () => {
    const client = snapshot([...visited(85), ...home(rows), ...home(top)]);
    const before = savedKeys(
      serializeOfflineCache(client, now, "visitedFirst"),
    );
    const after = savedKeys(serializeOfflineCache(client, now, "homeFirst"));
    // Before: the top rank, then visited titles, and none of Home's other rows
    expect(before.slice(0, top.length).map((key) => key[1])).toEqual(
      expect.arrayContaining(top.map((key) => key[1])),
    );
    expect(homeRows(before)).toHaveLength(0);
    expect(visits(before)).toEqual(
      upTo(OFFLINE_CACHE_LIMITS.queries - top.length),
    );
    // After: the same visits less the oldest, one for each row
    expect(visits(before).length - visits(after).length).toBe(rows.length);
    expect(visits(after)).toEqual(visits(before).slice(0, -rows.length));
  });
  test("query limit: nothing is given up while there is room for everything", () => {
    const client = snapshot([...visited(20), ...home(rows), ...home(top)]);
    const keys = savedKeys(serializeOfflineCache(client, now));
    expect(keys).toHaveLength(20 + rows.length + top.length);
    expect(visits(keys)).toEqual(upTo(20));
  });
  test("character limit: all of Home, then the most recent visited titles that fit", () => {
    // 30 visits of 40,000 characters do not fit in 1,000,000 by themselves
    const client = snapshot([
      ...visited(30, 40_000),
      ...home(rows, 20_000),
      ...home(top, 1_000),
    ]);
    const value = serializeOfflineCache(client, now)!;
    expect(value.length).toBeLessThanOrEqual(OFFLINE_CACHE_LIMITS.characters);
    const keys = savedKeys(value);
    // This is the character limit at work, not the query limit
    expect(keys.length).toBeLessThan(OFFLINE_CACHE_LIMITS.queries);
    expect(keys.slice(0, top.length).map((key) => key[1])).toEqual(
      expect.arrayContaining(top.map((key) => key[1])),
    );
    expect(homeRows(keys)).toHaveLength(rows.length);
    const kept = visits(keys);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(30);
    expect(kept).toEqual(upTo(kept.length));
  });
  test("character limit: before, visited titles took the room and Home's rows lost it", () => {
    const client = snapshot([
      ...visited(30, 40_000),
      ...home(rows, 20_000),
      ...home(top, 1_000),
    ]);
    const before = serializeOfflineCache(client, now, "visitedFirst")!;
    expect(before.length).toBeLessThanOrEqual(OFFLINE_CACHE_LIMITS.characters);
    expect(homeRows(savedKeys(before)).length).toBeLessThan(rows.length);
    const after = savedKeys(serializeOfflineCache(client, now, "homeFirst"));
    expect(visits(after).length).toBeLessThan(visits(savedKeys(before)).length);
  });
  test("a persister saves and restores in its own order, and leaves downloads alone", () => {
    const client = snapshot([...visited(85), ...home(rows), ...home(top)]);
    for (const [order, expected] of [
      [undefined, rows.length],
      ["homeFirst", rows.length],
      ["visitedFirst", 0],
    ] as const) {
      const storage = fakeStorage();
      const persister = makePersister(storage, order ? { order } : {});
      persister.persistClient(client);
      persister.flush();
      expect(
        homeRows(
          savedKeys(storage.values.get(offlineCacheBootKey(OFFLINE_CACHE_KEY))),
        ),
      ).toHaveLength(expected);
      const restored = persister.restoreClient() as PersistedClient;
      expect(restored.clientState.queries).toHaveLength(
        OFFLINE_CACHE_LIMITS.queries,
      );
      expect(
        homeRows(
          restored.clientState.queries.map(
            (query) => query.queryKey as string[],
          ),
        ),
      ).toHaveLength(expected);
      expect(storage.values.get("download-records")).toBe("authoritative");
    }
  });
});

describe("persistence pacing and cancellation", () => {
  test("coalesces changed responses and ignores fetch-state-only events", async () => {
    const storage = fakeStorage();
    const persister = makePersister(storage, { quietMs: 15, maxWaitMs: 100 });
    const first = snapshot([{ key: ["item", "one"], data: { progress: 1 } }]);
    persister.persistClient(first);
    persister.persistClient({ ...first, timestamp: Date.now() + 1 });
    persister.persistClient(
      snapshot([{ key: ["item", "one"], data: { progress: 2 } }]),
    );
    await tick(35);
    expect(storage.writes).toBe(1);
    const restored = persister.restoreClient() as PersistedClient;
    expect(restored.clientState.queries[0].state.data).toEqual({ progress: 2 });
    const same = snapshot([{ key: ["item", "same"], data: { progress: 3 } }]);
    persister.persistClient(same);
    persister.flush();
    persister.persistClient({ ...same, timestamp: Date.now() + 1 });
    await tick(35);
    expect(storage.writes).toBe(2);
  });
  test("holds writes through playback and the closing transition", async () => {
    const storage = fakeStorage();
    const pause = gate();
    const persister = makePersister(storage, { gate: pause, quietMs: 5 });
    pause.set(true);
    persister.persistClient(snapshot([{ key: ["item", "one"], data: 1 }]));
    await tick(15);
    expect(storage.writes).toBe(0);
    pause.set(false);
    await tick(20);
    expect(storage.writes).toBe(1);
  });
  test("removeClient cancels delayed and idle writes instead of resurrecting logout data", async () => {
    const storage = fakeStorage();
    let idle: (() => void) | undefined;
    const persister = makePersister(storage, {
      quietMs: 5,
      scheduleIdle: (callback) => {
        idle = callback;
        return () => {
          idle = undefined;
        };
      },
    });
    persister.persistClient(snapshot([{ key: ["item", "one"], data: 1 }]));
    await tick(15);
    expect(idle).toBeDefined();
    persister.removeClient();
    idle?.();
    await tick(15);
    expect(storage.values.has(OFFLINE_CACHE_KEY)).toBe(false);
    expect(storage.writes).toBe(0);
    expect(storage.values.get("download-records")).toBe("authoritative");
  });
  test("a background flush saves immediately even while playback is held", () => {
    const storage = fakeStorage();
    const pause = gate();
    const persister = makePersister(storage, { gate: pause });
    pause.set(true);
    persister.persistClient(snapshot([{ key: ["item", "one"], data: 1 }]));
    persister.flush();
    expect(storage.writes).toBe(1);
  });
  test("corrupt snapshots clear only the query-cache key", () => {
    const storage = fakeStorage();
    storage.values.set(OFFLINE_CACHE_KEY, "not-json");
    expect(makePersister(storage).restoreClient()).toBeUndefined();
    expect(storage.values.get("download-records")).toBe("authoritative");
  });
});

describe("scoped persistence, gcTime:0 guard, priority tiers, and dirty-flag flush", () => {
  test("includes library-recommended, kidHome, and recentlyAddedNewCount in offline roots", () => {
    expect(isOfflineCatalogKey(["library-recommended", "released", "m1"])).toBe(
      true,
    );
    expect(isOfflineCatalogKey(["kidHome", "continue", "scope"])).toBe(true);
    expect(
      isOfflineCatalogKey(["recentlyAddedNewCount", "server", "user", "s1"]),
    ).toBe(true);
  });

  test("rejects gcTime: 0 queries in eligible(), shouldDehydrateOfflineQuery(), and dirty-flag subscriber", () => {
    const client = snapshot([
      { key: ["item", "kid-title"], data: { Id: "k" } },
    ]);
    (client.clientState.queries[0] as { gcTime?: number }).gcTime = 0;
    const saved = JSON.parse(serializeOfflineCache(client)!);
    expect(saved.clientState.queries).toHaveLength(0);

    const live = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    live.setQueryDefaults(["item", "kid-1"], { gcTime: 0 });
    live.setQueryData(["item", "kid-1"], { Id: "kid-1" });
    live.setQueryData(["item", "adult-1"], { Id: "adult-1" });
    const kidQuery = live
      .getQueryCache()
      .find({ queryKey: ["item", "kid-1"] })!;
    const adultQuery = live
      .getQueryCache()
      .find({ queryKey: ["item", "adult-1"] })!;
    expect(shouldDehydrateOfflineQuery(kidQuery)).toBe(false);
    expect(shouldDehydrateOfflineQuery(adultQuery)).toBe(true);
    expect(
      shouldMarkOfflineCacheDirty({
        type: "added",
        query: kidQuery,
      }),
    ).toBe(false);
    expect(
      shouldMarkOfflineCacheDirty({
        type: "added",
        query: adultQuery,
      }),
    ).toBe(true);
    live.clear();
  });

  test("phone homeFirst ranks kidHome=0, library-count & recentlyAddedNewCount=1, library-recommended, collection-items & landing library-items=2; TV visitedFirst untouched", () => {
    const now = Date.now();
    const HOUR = 60 * 60 * 1000;
    const filler = Array.from({ length: 82 }, (_, i) => ({
      key: ["library-items", `lib-${i}`],
      data: { i },
      updatedAt: now - i,
    }));
    const allCollectionsKey = [
      "library-items",
      "boxsets",
      "all-collections",
      "s",
      "u",
      ["Ascending"],
      "plain",
    ];
    const unfilteredGridKey = [
      "library-items",
      "standup",
      "s",
      "u",
      [],
      [],
      [],
      ["SortName"],
      ["Ascending"],
      [],
      "",
      0,
      24,
      null,
    ];
    const filteredGridKey = [
      "library-items",
      "standup",
      "s",
      "u",
      ["Comedy"],
      [],
      [],
      ["SortName"],
      ["Ascending"],
      [],
      "",
      0,
      24,
      null,
    ];
    const entries = [
      ...filler,
      {
        key: filteredGridKey,
        data: { pages: [{ Items: [1] }], pageParams: [0] },
        updatedAt: now,
      },
      {
        key: allCollectionsKey,
        data: [{ Id: "c1" }],
        updatedAt: now - 3 * HOUR,
      },
      {
        key: unfilteredGridKey,
        data: { pages: [{ Items: [1] }], pageParams: [0] },
        updatedAt: now - 3 * HOUR,
      },
      {
        key: [
          "collection-items",
          "s",
          "u",
          "nfx",
          true,
          "All",
          [],
          [],
          [],
          ["PremiereDate"],
          ["Descending"],
          0,
        ],
        data: { pages: [{ Items: [1] }], pageParams: [0] },
        updatedAt: now - 3 * HOUR,
      },
      {
        key: ["library-recommended", "released", "movies"],
        data: [1],
        updatedAt: now - 3 * HOUR,
      },
      {
        key: ["recentlyAddedNewCount", "s", "u", "show-1"],
        data: 4,
        updatedAt: now - 4 * HOUR,
      },
      {
        key: ["library-count", "s", "u", "movies"],
        data: 120,
        updatedAt: now - 4 * HOUR,
      },
      {
        key: ["kidHome", "continue", "scope"],
        data: [1],
        updatedAt: now - 5 * HOUR,
      },
    ];
    const phoneKeys: unknown[][] = JSON.parse(
      serializeOfflineCache(snapshot(entries), now, "homeFirst")!,
    ).clientState.queries.map((q: { queryKey: unknown[] }) => q.queryKey);
    expect(phoneKeys[0][0]).toBe("kidHome");
    const tier1 = new Set([phoneKeys[1][0], phoneKeys[2][0]]);
    expect(tier1).toEqual(new Set(["library-count", "recentlyAddedNewCount"]));
    const tier2 = phoneKeys.slice(3, 7);
    expect(tier2.some((k) => k[0] === "library-recommended")).toBe(true);
    expect(tier2.some((k) => k[0] === "collection-items")).toBe(true);
    expect(
      tier2.some(
        (k) =>
          k[0] === "library-items" &&
          k[2] === "all-collections" &&
          k[6] === "plain",
      ),
    ).toBe(true);
    expect(
      tier2.some(
        (k) =>
          k[0] === "library-items" &&
          k[1] === "standup" &&
          k.length === 14 &&
          Array.isArray(k[4]) &&
          k[4].length === 0,
      ),
    ).toBe(true);
    // Filtered grid stays in Priority 3 (after tier 2)
    expect(
      tier2.some(
        (k) =>
          k[0] === "library-items" &&
          Array.isArray(k[4]) &&
          k[4].includes("Comedy"),
      ),
    ).toBe(false);

    // TV visitedFirst keeps all of those below visited items/home
    const tvEntries = [
      ...Array.from({ length: OFFLINE_CACHE_LIMITS.queries }, (_, i) => ({
        key: ["item", `v-${i}`],
        data: { i },
        updatedAt: now - i * 10,
      })),
      { key: ["library-count", "s", "u", "movies"], data: 120, updatedAt: now },
      { key: ["kidHome", "continue", "scope"], data: [1], updatedAt: now },
      { key: allCollectionsKey, data: [{ Id: "c1" }], updatedAt: now },
    ];
    const tvKeys: unknown[][] = JSON.parse(
      serializeOfflineCache(snapshot(tvEntries), now, "visitedFirst")!,
    ).clientState.queries.map((q: { queryKey: unknown[] }) => q.queryKey);
    expect(tvKeys).toHaveLength(OFFLINE_CACHE_LIMITS.queries);
    expect(tvKeys.every((k) => k[0] === "item")).toBe(true);
  });

  test("isolates snapshots per user & kid ceiling, and setActiveScope(null) protects User A during clearSessionState", () => {
    const storage = fakeStorage();
    const adultScopeA = offlineCacheScope("https://media.example/", "user-a")!;
    const adultScopeB = offlineCacheScope("https://media.example", "user-b")!;
    const kidScopeG = offlineCacheScope("https://media.example", "kid-1", 1)!;
    const kidScopePG = offlineCacheScope("https://media.example", "kid-1", 5)!;
    expect(adultScopeA).toBe("https://media.example::user-a");
    expect(kidScopeG).toBe("https://media.example::kid-1::kid:1");
    expect(offlineCacheKeyForScope(adultScopeA)).not.toBe(
      offlineCacheKeyForScope(adultScopeB),
    );
    expect(offlineCacheKeyForScope(kidScopeG)).not.toBe(
      offlineCacheKeyForScope(kidScopePG),
    );

    const live = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    const persister = makePersister(storage, {
      scoped: true,
      queryClient: live,
      quietMs: 5,
    });
    const unsub = persister.subscribeQueryClient(live);
    disposers.push(unsub);

    // Signed out (activeScope === null): writes are ignored
    live.setQueryData(["item", "pre-auth"], { Id: "pre-auth" });
    persister.flush();
    expect(storage.writes).toBe(0);

    // User A signs in (live has one :warm item + one :boot home query → 2 tier writes)
    persister.setActiveScope(adultScopeA);
    live.setQueryData(["home", "userViews", "user-a"], [{ Id: "lib-a" }]);
    persister.flush();
    expect(storage.writes).toBe(2);

    // Switching out of User A: flush -> setActiveScope(null) -> queryClient.clear()
    persister.flush();
    persister.setActiveScope(null);
    live.clear();
    persister.flush();
    // User A's snapshot is preserved intact on disk!
    const restoredA = persister.restoreClientForScope(adultScopeA);
    expect(restoredA?.clientState.queries).toHaveLength(2);
    expect(persister.restoreClientForScope(adultScopeB)).toBeUndefined();

    // User B signs in and saves separate cache
    persister.setActiveScope(adultScopeB);
    live.setQueryData(["home", "userViews", "user-b"], [{ Id: "lib-b" }]);
    persister.flush();
    const restoredB = persister.restoreClientForScope(adultScopeB);
    expect(restoredB?.clientState.queries.map((q) => q.queryKey)).toEqual([
      ["home", "userViews", "user-b"],
    ]);
    // User A still untouched
    expect(
      persister
        .restoreClientForScope(adultScopeA)
        ?.clientState.queries.some((q) => q.queryKey[2] === "user-a"),
    ).toBe(true);

    // Explicit sign-out removes only that scope
    persister.removeScope(adultScopeB);
    expect(persister.restoreClientForScope(adultScopeB)).toBeUndefined();
    expect(persister.restoreClientForScope(adultScopeA)).toBeDefined();
    live.clear();
  });

  test("dirty-flag mode calls getClient/dehydrate only once on flush and ignores observer events", async () => {
    const storage = fakeStorage();
    const live = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    let dehydrateCalls = 0;
    const persister = makePersister(storage, {
      scoped: true,
      quietMs: 15,
      getClient: () => {
        dehydrateCalls++;
        return {
          timestamp: Date.now(),
          buster: "",
          clientState: dehydrate(live),
        };
      },
    });
    const unsub = persister.subscribeQueryClient(live);
    disposers.push(unsub);
    persister.setActiveScope("https://media.example::user-a");

    // Non-catalog key does not mark dirty
    live.setQueryData(["search", "movies"], [1]);
    await tick(30);
    expect(dehydrateCalls).toBe(0);
    expect(storage.writes).toBe(0);

    // Multiple rapid catalog updates coalesce into a single dehydrate + write
    live.setQueryData(["item", "a"], { Id: "a" });
    live.setQueryData(["item", "b"], { Id: "b" });
    live.setQueryData(["item", "c"], { Id: "c" });
    expect(dehydrateCalls).toBe(0);
    await tick(35);
    expect(dehydrateCalls).toBe(1);
    expect(storage.writes).toBe(1);

    // Calling markDirty again with unchanged data skips redundant storage write
    persister.markDirty();
    persister.flush();
    expect(dehydrateCalls).toBe(2);
    expect(storage.writes).toBe(1);
    live.clear();
  });
});

describe("two-tier :boot / :warm offline cache split", () => {
  test("splits Priority 0+1 into :boot and Priority 2+3 into :warm within shared budget", () => {
    const now = Date.now();
    const client = snapshot([
      {
        key: ["home", "continueAndNextUp"],
        data: [{ Id: "c1" }],
        updatedAt: now,
      },
      {
        key: ["home", "userViews", "u1"],
        data: [{ Id: "v1" }],
        updatedAt: now,
      },
      {
        key: ["kidHome", "continue", "s"],
        data: [{ Id: "k1" }],
        updatedAt: now,
      },
      { key: ["library-count", "s", "u1", "movies"], data: 42, updatedAt: now },
      {
        key: ["recentlyAddedNewCount", "s", "u1", "show-1"],
        data: 3,
        updatedAt: now,
      },
      { key: ["item", "m1"], data: { Id: "m1" }, updatedAt: now },
      { key: ["series", "s1"], data: { Id: "s1" }, updatedAt: now },
      {
        key: ["library-recommended", "released", "movies"],
        data: [1],
        updatedAt: now,
      },
      { key: ["favorites", "u1"], data: [2], updatedAt: now },
    ]);

    const { boot, warm } = serializeOfflineCacheTiers(client, now, "homeFirst");
    expect(boot).toBeDefined();
    expect(warm).toBeDefined();
    expect((boot?.length ?? 0) + (warm?.length ?? 0)).toBeLessThanOrEqual(
      OFFLINE_CACHE_LIMITS.characters,
    );

    const bootRoots = JSON.parse(boot!).clientState.queries.map(
      (q: { queryKey: string[] }) => q.queryKey[0],
    );
    const warmRoots = JSON.parse(warm!).clientState.queries.map(
      (q: { queryKey: string[] }) => q.queryKey[0],
    );
    expect(bootRoots.sort()).toEqual([
      "home",
      "home",
      "kidHome",
      "library-count",
      "recentlyAddedNewCount",
    ]);
    expect(warmRoots.sort()).toEqual([
      "favorites",
      "item",
      "library-recommended",
      "series",
    ]);
  });

  test("restoreBootClientForScope never reads :warm, and ensureWarmCacheHydrated hydrates once without dirtying or overwriting fresher live data", () => {
    const readKeys: string[] = [];
    const base = fakeStorage();
    const storage = {
      ...base,
      getItem: (key: string) => {
        readKeys.push(key);
        return base.getItem(key);
      },
    };
    const scope = offlineCacheScope("https://media.example", "user-a")!;
    const baseKey = offlineCacheKeyForScope(scope);
    const bootKey = offlineCacheBootKey(baseKey);
    const warmKey = offlineCacheWarmKey(baseKey);

    const writer = makePersister(storage, { scoped: true });
    writer.setActiveScope(scope);
    const now = Date.now();
    writer.persistClient(
      snapshot([
        {
          key: ["home", "userViews", "user-a"],
          data: ["movies"],
          updatedAt: now - 5_000,
        },
        {
          key: ["item", "m1"],
          data: { Id: "m1", Name: "Stale" },
          updatedAt: now - 5_000,
        },
        {
          key: ["series", "s1"],
          data: { Id: "s1", Name: "CachedShow" },
          updatedAt: now - 5_000,
        },
      ]),
    );
    writer.flush();
    expect(base.values.has(bootKey)).toBe(true);
    expect(base.values.has(warmKey)).toBe(true);
    expect(base.values.has(baseKey)).toBe(false);

    // Cold boot: restore :boot synchronously — must never touch :warm
    readKeys.length = 0;
    const live = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    const reader = makePersister(storage, { scoped: true, queryClient: live });
    const unsub = reader.subscribeQueryClient(live);
    disposers.push(unsub);
    reader.setActiveScope(scope);

    const boot = reader.restoreBootClientForScope(scope);
    expect(boot?.clientState.queries.map((q) => q.queryKey)).toEqual([
      ["home", "userViews", "user-a"],
    ]);
    expect(readKeys).toEqual([bootKey]);

    // User fetches fresher live data for m1 before :warm hydrates
    live.setQueryData(
      ["item", "m1"],
      { Id: "m1", Name: "Fresh" },
      { updatedAt: now },
    );

    // Refuses to hydrate for a different scope
    expect(
      reader.ensureWarmCacheHydrated(
        live,
        offlineCacheScope("https://media.example", "user-b")!,
      ),
    ).toBe(false);

    // Hydrates :warm once for the active scope
    const writesBeforeWarm = base.writes;
    expect(reader.ensureWarmCacheHydrated(live, scope)).toBe(true);
    expect(reader.ensureWarmCacheHydrated(live, scope)).toBe(false);
    // Preserves fresher live data and adds cached series
    expect(live.getQueryData(["item", "m1"])).toEqual({
      Id: "m1",
      Name: "Fresh",
    });
    expect(live.getQueryData(["series", "s1"])).toEqual({
      Id: "s1",
      Name: "CachedShow",
    });

    // Hydrating :warm alone should not have scheduled or caused extra writes
    expect(base.writes).toBe(writesBeforeWarm);

    // Merged restoreClientForScope still returns both tiers
    const merged = reader.restoreClientForScope(scope);
    expect(merged?.clientState.queries).toHaveLength(3);
    live.clear();
  });

  test("early flush before :warm hydration preserves :warm on disk, and per-tier dirty tracking skips unchanged tier writes", () => {
    const storage = fakeStorage();
    const scope = offlineCacheScope("https://media.example", "user-a")!;
    const baseKey = offlineCacheKeyForScope(scope);
    const bootKey = offlineCacheBootKey(baseKey);
    const warmKey = offlineCacheWarmKey(baseKey);

    // Seed both tiers on disk from prior session
    const writer = makePersister(storage, { scoped: true });
    writer.setActiveScope(scope);
    writer.persistClient(
      snapshot([
        { key: ["home", "userViews", "user-a"], data: ["old"] },
        { key: ["item", "cached-movie"], data: { Id: "cached-movie" } },
      ]),
    );
    writer.flush();
    expect(storage.values.has(bootKey)).toBe(true);
    expect(storage.values.has(warmKey)).toBe(true);

    // New session: only :boot hydrated so far; a home query updates and flushes
    const live = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    const session = makePersister(storage, { scoped: true, queryClient: live });
    disposers.push(session.subscribeQueryClient(live));
    session.setActiveScope(scope);
    const writesStart = storage.writes;

    live.setQueryData(["home", "userViews", "user-a"], ["fresh"]);
    session.flush();
    // Only :boot was written (1 write) and existing :warm on disk was preserved!
    expect(storage.writes).toBe(writesStart + 1);
    expect(storage.values.has(warmKey)).toBe(true);
    expect(
      session
        .restoreWarmClientForScope(scope)
        ?.clientState.queries.map((q) => q.queryKey),
    ).toEqual([["item", "cached-movie"]]);

    // Now hydrate :warm and update a :warm query — only :warm should write (1 write)
    session.ensureWarmCacheHydrated(live, scope);
    const writesBeforeItem = storage.writes;
    live.setQueryData(["item", "new-movie"], { Id: "new-movie" });
    session.flush();
    expect(storage.writes).toBe(writesBeforeItem + 1);
    live.clear();
  });

  test("migrates legacy single-key snapshots cleanly and removeScope/removeClient delete :boot, :warm, and legacy keys", () => {
    const storage = fakeStorage();
    const scopeA = offlineCacheScope("https://media.example", "user-a")!;
    const scopeB = offlineCacheScope("https://media.example", "user-b")!;
    const keyA = offlineCacheKeyForScope(scopeA);
    const keyB = offlineCacheKeyForScope(scopeB);

    // Write legacy single-key snapshot for scopeA
    storage.values.set(
      keyA,
      JSON.stringify(
        snapshot([
          { key: ["home", "continueAndNextUp"], data: [1] },
          { key: ["item", "legacy-item"], data: { Id: "legacy-item" } },
        ]),
      ),
    );

    const persister = makePersister(storage, { scoped: true });
    // Boot restore reads legacy once and returns only boot queries
    const bootA = persister.restoreBootClientForScope(scopeA);
    expect(bootA?.clientState.queries.map((q) => q.queryKey)).toEqual([
      ["home", "continueAndNextUp"],
    ]);
    // Warm restore gets the stashed warm half without losing it
    const warmA = persister.restoreWarmClientForScope(scopeA);
    expect(warmA?.clientState.queries.map((q) => q.queryKey)).toEqual([
      ["item", "legacy-item"],
    ]);

    // Next save writes tiered keys and removes legacy key
    persister.setActiveScope(scopeA);
    persister.persistClient(
      snapshot([
        { key: ["home", "continueAndNextUp"], data: [2] },
        { key: ["item", "migrated-item"], data: { Id: "migrated-item" } },
      ]),
    );
    persister.flush();
    expect(storage.values.has(keyA)).toBe(false);
    expect(storage.values.has(offlineCacheBootKey(keyA))).toBe(true);
    expect(storage.values.has(offlineCacheWarmKey(keyA))).toBe(true);

    // Save scopeB too, plus seed a legacy key for scopeB
    persister.setActiveScope(scopeB);
    persister.persistClient(
      snapshot([
        { key: ["home", "userViews", "user-b"], data: ["b"] },
        { key: ["item", "b1"], data: { Id: "b1" } },
      ]),
    );
    persister.flush();
    storage.values.set(keyB, "stale-legacy");

    // removeScope(scopeB) wipes :boot, :warm, AND legacy for scopeB only
    persister.removeScope(scopeB);
    expect(storage.values.has(keyB)).toBe(false);
    expect(storage.values.has(offlineCacheBootKey(keyB))).toBe(false);
    expect(storage.values.has(offlineCacheWarmKey(keyB))).toBe(false);
    // scopeA and unrelated storage keys remain untouched
    expect(storage.values.has(offlineCacheBootKey(keyA))).toBe(true);
    expect(storage.values.has(offlineCacheWarmKey(keyA))).toBe(true);
    expect(storage.values.get("download-records")).toBe("authoritative");

    // removeClient on active scopeA wipes all keys for scopeA
    persister.setActiveScope(scopeA);
    storage.values.set(keyA, "stale-legacy-a");
    persister.removeClient();
    expect(storage.values.has(keyA)).toBe(false);
    expect(storage.values.has(offlineCacheBootKey(keyA))).toBe(false);
    expect(storage.values.has(offlineCacheWarmKey(keyA))).toBe(false);
    expect(storage.values.get("download-records")).toBe("authoritative");
  });

  test("early flush with a newly fetched warm query merges persisted :warm instead of wiping it, and legacy warm entries survive early flush", () => {
    const storage = fakeStorage();
    const scope = offlineCacheScope("https://media.example", "user-a")!;
    const baseKey = offlineCacheKeyForScope(scope);
    const warmKey = offlineCacheWarmKey(baseKey);

    // 1) Seed persisted :boot + :warm on disk from a prior session
    const writer = makePersister(storage, { scoped: true });
    writer.setActiveScope(scope);
    const t0 = Date.now() - 10_000;
    writer.persistClient(
      snapshot([
        { key: ["home", "userViews", "user-a"], data: ["old"], updatedAt: t0 },
        {
          key: ["series", "existing-show"],
          data: { Id: "existing-show" },
          updatedAt: t0,
        },
        {
          key: ["item", "m1"],
          data: { Id: "m1", Name: "Old" },
          updatedAt: t0,
        },
      ]),
    );
    writer.flush();

    // New session: user immediately taps m1 & backgrounds before async :warm hydration runs
    const live = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    const session = makePersister(storage, { scoped: true, queryClient: live });
    disposers.push(session.subscribeQueryClient(live));
    session.setActiveScope(scope);

    live.setQueryData(
      ["item", "m1"],
      { Id: "m1", Name: "Fresh" },
      { updatedAt: Date.now() },
    );
    session.flush();

    // Persisted :warm must contain BOTH the prior cached series AND the fresher m1
    const restoredWarm = session.restoreWarmClientForScope(scope);
    const warmByKey = new Map(
      (restoredWarm?.clientState.queries ?? []).map((q) => [
        JSON.stringify(q.queryKey),
        q.state.data,
      ]),
    );
    expect(warmByKey.get(JSON.stringify(["series", "existing-show"]))).toEqual({
      Id: "existing-show",
    });
    expect(warmByKey.get(JSON.stringify(["item", "m1"]))).toEqual({
      Id: "m1",
      Name: "Fresh",
    });
    live.clear();

    // 2) Legacy single-key upgrade: early :boot-only flush before warm hydration must NOT drop legacy warm half
    const legacyStorage = fakeStorage();
    const legacyKey = offlineCacheKeyForScope(scope);
    legacyStorage.values.set(
      legacyKey,
      JSON.stringify(
        snapshot([
          { key: ["home", "continueAndNextUp"], data: [1], updatedAt: t0 },
          {
            key: ["series", "legacy-show"],
            data: { Id: "legacy-show" },
            updatedAt: t0,
          },
        ]),
      ),
    );
    const legacyLive = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    const legacySession = makePersister(legacyStorage, {
      scoped: true,
      queryClient: legacyLive,
    });
    disposers.push(legacySession.subscribeQueryClient(legacyLive));
    legacySession.setActiveScope(scope);

    // Boot restores only boot tier & stashes legacy warm half
    const boot = legacySession.restoreBootClientForScope(scope);
    expect(boot?.clientState.queries.map((q) => q.queryKey)).toEqual([
      ["home", "continueAndNextUp"],
    ]);
    // Early boot-only flush happens before ensureWarmCacheHydrated
    legacyLive.setQueryData(["home", "continueAndNextUp"], [2]);
    legacySession.flush();

    // Legacy warm entry must still hydrate cleanly afterwards!
    expect(legacySession.ensureWarmCacheHydrated(legacyLive, scope)).toBe(true);
    expect(legacyLive.getQueryData(["series", "legacy-show"])).toEqual({
      Id: "legacy-show",
    });
    // Empty flush before warm hydration on a fresh session must not wipe :warm either
    const emptyLive = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    const emptySession = makePersister(storage, {
      scoped: true,
      queryClient: emptyLive,
    });
    emptySession.setActiveScope(scope);
    emptySession.markDirty();
    emptySession.flush();
    expect(storage.values.has(warmKey)).toBe(true);
    legacyLive.clear();
    emptyLive.clear();
  });
});
