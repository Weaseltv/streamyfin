import {
  dehydrate,
  type QueryCacheNotifyEvent,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import type {
  PersistedClient,
  Persister,
} from "@tanstack/react-query-persist-client";
import { NEW_EPISODE_COUNT_ROOT } from "@/utils/jellyfin/showCards";

export const OFFLINE_CACHE_KEY = "REACT_QUERY_OFFLINE_CACHE";
export const OFFLINE_CACHE_LIMITS = {
  characters: 1_000_000,
  queries: 80,
  pages: 2,
  ageMs: 24 * 60 * 60 * 1000,
} as const;

// Download records, files and credentials have their own stores.
// Keep useful catalog metadata, rather than live sessions, search results,
// playback negotiation, service recommendations or whole-series summaries.
const OFFLINE_ROOTS = new Set([
  "home",
  "kidHome",
  NEW_EPISODE_COUNT_ROOT,
  "item",
  "library",
  "library-items",
  "library-recommended",
  "library-data",
  "library-count",
  "collection",
  "collection-items",
  "favorites",
  "series",
  "seasons",
  "episodes",
  "adjacentItems",
  "nextItem",
  "nextUp",
  "nextUp-all",
  "resumeItems",
  "continueWatching",
  "filters",
  "actor",
  "similarItems",
  "user-views",
  "authUser",
  "jellyfin",
  "cultures",
]);

export function isOfflineCatalogKey(key: QueryKey) {
  return typeof key[0] === "string" && OFFLINE_ROOTS.has(key[0]);
}

/**
 * Deterministic scope identifier for per-user MMKV cache isolation:
 * - Adults: `${basePath}::${userId}`
 * - Verified kids: `${basePath}::${userId}::kid:${verifiedCeiling}`
 *   so tightening a kid's parental rating ceiling immediately invalidates
 *   older cached rows without leaking higher-rated titles.
 */
export function offlineCacheScope(
  basePath: string | null | undefined,
  userId: string | null | undefined,
  verifiedCeiling?: number | null,
): string | null {
  if (!basePath || !userId) return null;
  const normalizedBase = basePath.replace(/\/+$/, "");
  if (verifiedCeiling != null) {
    return `${normalizedBase}::${userId}::kid:${verifiedCeiling}`;
  }
  return `${normalizedBase}::${userId}`;
}

function hashScope(scope: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < scope.length; i++) {
    const ch = scope.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

export function offlineCacheKeyForScope(
  scope: string | null | undefined,
): string {
  if (!scope) return OFFLINE_CACHE_KEY;
  return `${OFFLINE_CACHE_KEY}:${hashScope(scope)}`;
}

type Query = PersistedClient["clientState"]["queries"][number] & {
  gcTime?: number;
};

/**
 * A collection grid opened at a letter (its key ends in a start position
 * other than 0) is a place in a list, not something to restore, and its pages
 * are large.
 */
function isCollectionJump(key: QueryKey) {
  const start = key[key.length - 1];
  return (
    key[0] === "collection-items" && typeof start === "number" && start > 0
  );
}

/**
 * Library alphabet indices and alphabet-jumped pages (startIndex > 0 at key[11])
 * are transient navigation state, not landing views to persist offline.
 */
function isNonLandingLibraryKey(key: QueryKey) {
  return (
    key[0] === "library-items" &&
    (key[2] === "alphabet" || (typeof key[11] === "number" && key[11] > 0))
  );
}

/**
 * Landing `library-items` views promoted to Priority 2 on phones:
 * - Collections (`all-collections` `"plain"`)
 * - Unfiltered page-0 mobile grids (14-element key, empty filters/search, jumpStart 0, no group)
 */
function isLandingLibraryKey(key: QueryKey) {
  if (key[0] !== "library-items") return false;
  if (key[2] === "all-collections" && key[6] === "plain") return true;
  if (key.length !== 14) return false;
  const genres = key[4];
  const years = key[5];
  const tags = key[6];
  const filterBy = key[9];
  const searchTerm = key[10];
  const jumpStart = key[11];
  const group = key[13];
  return (
    Array.isArray(genres) &&
    genres.length === 0 &&
    Array.isArray(years) &&
    years.length === 0 &&
    Array.isArray(tags) &&
    tags.length === 0 &&
    Array.isArray(filterBy) &&
    filterBy.length === 0 &&
    searchTerm === "" &&
    jumpStart === 0 &&
    (group === null || group === undefined)
  );
}

function isExcludedOfflineKey(key: QueryKey) {
  return isCollectionJump(key) || isNonLandingLibraryKey(key);
}

/**
 * Filter applied during `dehydrate()` of a live `QueryClient`.
 * Enforces `gcTime !== 0` so no kid title/item/series query (`gcTime: 0`) can
 * ever enter a persisted snapshot.
 */
export function shouldDehydrateOfflineQuery(query: {
  queryKey: QueryKey;
  gcTime?: number;
  options?: { gcTime?: number };
  state: { status: string };
}): boolean {
  if (query.gcTime === 0 || query.options?.gcTime === 0) return false;
  return (
    isOfflineCatalogKey(query.queryKey) &&
    !isExcludedOfflineKey(query.queryKey) &&
    query.state.status === "success"
  );
}

/**
 * True only for QueryCache events that actually change persisted catalog data.
 * Ignores non-catalog roots, `gcTime: 0` queries, observer lifecycle events,
 * and fetch-in-flight / pause / continue / error transitions.
 */
export function shouldMarkOfflineCacheDirty(
  event: QueryCacheNotifyEvent,
): boolean {
  const query = event.query;
  if (query.gcTime === 0 || query.options?.gcTime === 0) return false;
  if (
    !isOfflineCatalogKey(query.queryKey) ||
    isExcludedOfflineKey(query.queryKey)
  )
    return false;
  if (event.type === "added") return query.state.status === "success";
  if (event.type === "removed") return true;
  if (event.type === "updated") {
    const actionType = event.action.type;
    return (
      actionType === "success" ||
      actionType === "setState" ||
      actionType === "invalidate"
    );
  }
  return false;
}

function eligible(query: Query, now: number) {
  return (
    query.gcTime !== 0 &&
    isOfflineCatalogKey(query.queryKey) &&
    !isExcludedOfflineKey(query.queryKey) &&
    query.state.status === "success" &&
    now - query.state.dataUpdatedAt <= OFFLINE_CACHE_LIMITS.ageMs
  );
}
/**
 * Which queries are saved first when there are more than the limits allow.
 *
 * Both start with what Home opens on: the Continue Watching and Next Up lists
 * and the list of libraries (plus `kidHome` for verified kid profiles on phone).
 *
 * - `homeFirst` (phones):
 *   - `0`: Home top rows (`continueAndNextUp`, `resumeItems`, `nextUp-all`,
 *     `userViews`) and `kidHome`
 *   - `1`: Other `home` rows, `library-count` (<1 KB total), and
 *     `recentlyAddedNewCount` (`NEW_EPISODE_COUNT_ROOT`)
 *   - `2`: Visited titles (`item`, `series`), `library-recommended`,
 *     `collection-items`, and landing `library-items` (`all-collections`
 *     `"plain"` and unfiltered page-0 grids)
 *   - `3`: Everything else
 * - `visitedFirst`: visited titles before the rest of Home, the order before
 *   that change. The TV build keeps it untouched.
 *
 * Downloaded titles are not part of this: their pages read the downloads
 * store, never this cache.
 */
export type OfflineCacheOrder = "homeFirst" | "visitedFirst";

function priority(query: Query, order: OfflineCacheOrder) {
  const root = query.queryKey[0];
  const home = root === "home";
  if (
    home &&
    ["continueAndNextUp", "resumeItems", "nextUp-all", "userViews"].includes(
      String(query.queryKey[1]),
    )
  )
    return 0;
  if (order === "homeFirst") {
    if (root === "kidHome") return 0;
    if (home || root === "library-count" || root === NEW_EPISODE_COUNT_ROOT)
      return 1;
    if (
      root === "item" ||
      root === "series" ||
      root === "library-recommended" ||
      root === "collection-items" ||
      isLandingLibraryKey(query.queryKey)
    )
      return 2;
  } else {
    const visited = root === "item" || root === "series";
    if (visited) return 1;
    if (home) return 2;
  }
  return 3;
}
function candidates(
  client: PersistedClient,
  now: number,
  order: OfflineCacheOrder,
) {
  return client.clientState.queries
    .filter((query) => eligible(query as Query, now))
    .sort(
      (a, b) =>
        priority(a as Query, order) - priority(b as Query, order) ||
        b.state.dataUpdatedAt - a.state.dataUpdatedAt,
    );
}
function boundedQuery(query: Query): Query {
  const data = query.state.data as
    | { pages?: unknown[]; pageParams?: unknown[] }
    | undefined;
  if (!Array.isArray(data?.pages) || !Array.isArray(data?.pageParams))
    return query;
  // A contiguous prefix preserves accumulated-item pagination and pageParams.
  // Never truncate an episode/season/album array used for counts or a queue.
  // A collection grid keeps its first page only: a streaming service's later
  // pages hold 300 titles each, and the page itself keeps only the first
  // when it is closed.
  const pages =
    query.queryKey[0] === "collection-items" ||
    query.queryKey[0] === "library-items"
      ? 1
      : OFFLINE_CACHE_LIMITS.pages;
  return {
    ...query,
    state: {
      ...query.state,
      data: {
        ...data,
        pages: data.pages.slice(0, pages),
        pageParams: data.pageParams.slice(0, pages),
      },
    },
  };
}

/** Serialize each selected query once, with a hard bound on the final string. */
export function serializeOfflineCache(
  client: PersistedClient,
  now = Date.now(),
  order: OfflineCacheOrder = "homeFirst",
) {
  const prefix = `{"timestamp":${JSON.stringify(client.timestamp)},"buster":${JSON.stringify(client.buster)},"clientState":{"mutations":${JSON.stringify(client.clientState.mutations)},"queries":[`;
  const suffix = "]}}";
  let length = prefix.length + suffix.length;
  if (length > OFFLINE_CACHE_LIMITS.characters) return undefined;
  const chunks: string[] = [];
  for (const query of candidates(client, now, order)) {
    if (chunks.length >= OFFLINE_CACHE_LIMITS.queries) break;
    const chunk = JSON.stringify(boundedQuery(query as Query));
    const cost = chunk.length + (chunks.length ? 1 : 0);
    if (length + cost > OFFLINE_CACHE_LIMITS.characters) continue;
    chunks.push(chunk);
    length += cost;
  }
  return prefix + chunks.join(",") + suffix;
}

interface Storage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}
interface PauseGate {
  readonly isHeld: boolean;
  subscribeHold: (listener: (held: boolean) => void) => () => void;
}
interface Options {
  gate?: PauseGate;
  /** What is saved first over the limits; phones' order unless told otherwise. */
  order?: OfflineCacheOrder;
  quietMs?: number;
  maxWaitMs?: number;
  scheduleIdle?: (callback: () => void) => () => void;
  /** Live QueryClient for lazy dehydrate-on-flush via `markDirty()`. */
  queryClient?: QueryClient;
  /** Custom snapshot builder for lazy dehydrate-on-flush (overrides `queryClient`). */
  getClient?: () => PersistedClient;
  buster?: string;
  /**
   * When true, persistence starts inactive (`activeScope = null`) and refuses
   * writes until `setActiveScope(scope)` is called with an authenticated scope.
   */
  scoped?: boolean;
}

export type OfflinePersister = Persister & {
  flush: () => void;
  dispose: () => void;
  setActiveScope: (scope: string | null) => void;
  getActiveScope: () => string | null;
  restoreClientForScope: (scope: string) => PersistedClient | undefined;
  removeScope: (scope: string | null) => void;
  markDirty: () => void;
  subscribeQueryClient: (client: QueryClient) => () => void;
};

export function createOfflinePersister(
  storage: Storage,
  options: Options = {},
): OfflinePersister {
  const order = options.order ?? "homeFirst";
  let scopeMode: "unscoped" | "scoped" = options.scoped ? "scoped" : "unscoped";
  let activeScope: string | null = null;
  let boundClient: QueryClient | undefined = options.queryClient;
  let dirty = false;
  let pending: PersistedClient | undefined;
  let pendingFingerprint: string | undefined;
  let writtenFingerprint: string | undefined;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let cancelIdle: (() => void) | undefined;
  const identities = new WeakMap<object, number>();
  let nextIdentity = 0;

  const activeKey = (): string | null => {
    if (scopeMode === "unscoped") return OFFLINE_CACHE_KEY;
    if (!activeScope) return null;
    return offlineCacheKeyForScope(activeScope);
  };

  const fingerprint = (client: PersistedClient) => {
    const queries = candidates(client, Date.now(), order).map((query) => {
      const data = query.state.data;
      let identity: string | number;
      if (data !== null && typeof data === "object") {
        if (!identities.has(data)) identities.set(data, ++nextIdentity);
        identity = identities.get(data)!;
      } else identity = JSON.stringify(data) ?? "undefined";
      return `${query.queryHash}:${query.state.dataUpdatedAt}:${identity}`;
    });
    return (
      client.buster + JSON.stringify([queries, client.clientState.mutations])
    );
  };
  const cancel = () => {
    clearTimeout(quietTimer);
    clearTimeout(maxTimer);
    cancelIdle?.();
    quietTimer = undefined;
    maxTimer = undefined;
    cancelIdle = undefined;
  };
  const produceDirtyClient = (): PersistedClient | undefined => {
    if (options.getClient) return options.getClient();
    if (!boundClient) return undefined;
    return {
      timestamp: Date.now(),
      buster: options.buster ?? "",
      clientState: dehydrate(boundClient, {
        shouldDehydrateQuery: shouldDehydrateOfflineQuery,
      }),
    };
  };
  const writeSnapshot = (
    key: string,
    client: PersistedClient,
    fp: string | undefined,
  ) => {
    const value = serializeOfflineCache(client, Date.now(), order);
    if (value === undefined) return;
    try {
      storage.setItem(key, value);
      writtenFingerprint = fp;
      pending = undefined;
      pendingFingerprint = undefined;
      dirty = false;
    } catch (error) {
      // Keep the prior valid snapshot if disk/storage is temporarily unavailable.
      console.warn("Offline catalog save failed", error);
    }
  };
  const flush = () => {
    cancel();
    const key = activeKey();
    if (!key) {
      dirty = false;
      pending = undefined;
      pendingFingerprint = undefined;
      return;
    }
    if (dirty) {
      const client = produceDirtyClient();
      if (!client) {
        dirty = false;
        return;
      }
      if (
        !client.clientState.queries.length &&
        !client.clientState.mutations.length
      ) {
        dirty = false;
        pending = undefined;
        pendingFingerprint = undefined;
        writtenFingerprint = undefined;
        storage.removeItem(key);
        return;
      }
      const next = fingerprint(client);
      if (next === writtenFingerprint) {
        dirty = false;
        return;
      }
      writeSnapshot(key, client, next);
      return;
    }
    if (!pending) return;
    writeSnapshot(key, pending, pendingFingerprint);
  };
  const idleFlush = () => {
    if (options.gate?.isHeld) {
      cancel();
      return;
    }
    cancel();
    if (options.scheduleIdle)
      cancelIdle = options.scheduleIdle(() => {
        cancelIdle = undefined;
        if (!options.gate?.isHeld) flush();
      });
    else flush();
  };
  const schedule = () => {
    if ((!pending && !dirty) || options.gate?.isHeld || !activeKey()) return;
    clearTimeout(quietTimer);
    cancelIdle?.();
    cancelIdle = undefined;
    quietTimer = setTimeout(idleFlush, options.quietMs ?? 3500);
    if (!maxTimer) maxTimer = setTimeout(idleFlush, options.maxWaitMs ?? 15000);
  };
  const unsubscribe = options.gate?.subscribeHold((held) => {
    if (held) cancel();
    else schedule();
  });
  const restoreFromKey = (key: string): PersistedClient | undefined => {
    const value = storage.getItem(key);
    if (!value) return undefined;
    try {
      // Legacy caches migrate once; future writes/reads are capped at 1M.
      if (value.length > 8 * OFFLINE_CACHE_LIMITS.characters) {
        storage.removeItem(key);
        return undefined;
      }
      const client = JSON.parse(value) as PersistedClient;
      if (
        typeof client.timestamp !== "number" ||
        typeof client.buster !== "string" ||
        !Array.isArray(client.clientState?.queries) ||
        !Array.isArray(client.clientState?.mutations)
      )
        throw new Error("Invalid catalog snapshot");
      if (value.length > OFFLINE_CACHE_LIMITS.characters) {
        const bounded = serializeOfflineCache(client, Date.now(), order);
        return bounded ? (JSON.parse(bounded) as PersistedClient) : undefined;
      }
      return {
        ...client,
        clientState: {
          ...client.clientState,
          queries: candidates(client, Date.now(), order)
            .slice(0, OFFLINE_CACHE_LIMITS.queries)
            .map((query) => boundedQuery(query as Query)),
        },
      };
    } catch {
      storage.removeItem(key);
      return undefined;
    }
  };
  const removeClient = () => {
    cancel();
    dirty = false;
    pending = undefined;
    pendingFingerprint = undefined;
    writtenFingerprint = undefined;
    const key = activeKey();
    if (key) storage.removeItem(key);
  };
  const setActiveScope = (scope: string | null) => {
    scopeMode = "scoped";
    if (activeScope === scope) return;
    cancel();
    activeScope = scope;
    dirty = false;
    pending = undefined;
    pendingFingerprint = undefined;
    writtenFingerprint = undefined;
  };
  const removeScope = (scope: string | null) => {
    const key = offlineCacheKeyForScope(scope);
    if (
      (scope === null && scopeMode === "unscoped") ||
      (scope !== null && scope === activeScope)
    ) {
      cancel();
      dirty = false;
      pending = undefined;
      pendingFingerprint = undefined;
      writtenFingerprint = undefined;
    }
    storage.removeItem(key);
  };
  const markDirty = () => {
    if (!activeKey()) return;
    dirty = true;
    schedule();
  };
  return {
    persistClient(client) {
      if (!activeKey()) return;
      if (
        !client.clientState.queries.length &&
        !client.clientState.mutations.length
      ) {
        removeClient();
        return;
      }
      const next = fingerprint(client);
      if (next === writtenFingerprint) {
        cancel();
        pending = undefined;
        pendingFingerprint = undefined;
        return;
      }
      pending = client;
      if (next === pendingFingerprint) return; // Fetch-state events do not reset quiet time.
      pendingFingerprint = next;
      schedule();
    },
    restoreClient() {
      const key = activeKey();
      if (!key) return undefined;
      const restored = restoreFromKey(key);
      if (!restored) {
        cancel();
        dirty = false;
        pending = undefined;
        pendingFingerprint = undefined;
        writtenFingerprint = undefined;
      }
      return restored;
    },
    restoreClientForScope(scope: string) {
      return restoreFromKey(offlineCacheKeyForScope(scope));
    },
    removeClient,
    setActiveScope,
    getActiveScope: () => activeScope,
    removeScope,
    markDirty,
    subscribeQueryClient(client: QueryClient) {
      boundClient = client;
      return client.getQueryCache().subscribe((event) => {
        if (shouldMarkOfflineCacheDirty(event)) markDirty();
      });
    },
    // Foreground saves respect the gate. Explicit background flush finishes
    // the latest snapshot before the process can be killed.
    flush,
    dispose() {
      cancel();
      unsubscribe?.();
    },
  };
}
