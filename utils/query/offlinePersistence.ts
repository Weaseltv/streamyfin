import {
  dehydrate,
  hydrate,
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

export function offlineCacheBootKey(baseKey: string): string {
  return `${baseKey}:boot`;
}

export function offlineCacheWarmKey(baseKey: string): string {
  return `${baseKey}:warm`;
}

export type OfflineCacheTier = "boot" | "warm" | "all";

/**
 * Boot-tier queries (Priority 0 + 1 in `homeFirst`): everything Home needs to
 * paint Frame 1 synchronously without parsing detail/library/collection blobs.
 */
export function isBootTierQuery(query: { queryKey: QueryKey }): boolean {
  const root = query.queryKey[0];
  return (
    root === "home" ||
    root === "kidHome" ||
    root === "library-count" ||
    root === NEW_EPISODE_COUNT_ROOT
  );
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

/**
 * Serialize selected queries into two tiers (`:boot` for Home/Frame-1 queries
 * + paused mutations, `:warm` for visited detail/library/collection queries)
 * sharing the single total character & query budget.
 */
export function serializeOfflineCacheTiers(
  client: PersistedClient,
  now = Date.now(),
  order: OfflineCacheOrder = "homeFirst",
): { boot: string | undefined; warm: string | undefined } {
  const bootPrefix = `{"timestamp":${JSON.stringify(client.timestamp)},"buster":${JSON.stringify(client.buster)},"clientState":{"mutations":${JSON.stringify(client.clientState.mutations)},"queries":[`;
  const warmPrefix = `{"timestamp":${JSON.stringify(client.timestamp)},"buster":${JSON.stringify(client.buster)},"clientState":{"mutations":[],"queries":[`;
  const suffix = "]}}";

  const bootOverhead = bootPrefix.length + suffix.length;
  const warmOverhead = warmPrefix.length + suffix.length;
  if (bootOverhead > OFFLINE_CACHE_LIMITS.characters) {
    return { boot: undefined, warm: undefined };
  }

  let totalLength = bootOverhead;
  let totalQueries = 0;
  const bootChunks: string[] = [];
  const warmChunks: string[] = [];

  for (const query of candidates(client, now, order)) {
    if (totalQueries >= OFFLINE_CACHE_LIMITS.queries) break;
    const chunk = JSON.stringify(boundedQuery(query as Query));
    if (isBootTierQuery(query)) {
      const cost = chunk.length + (bootChunks.length ? 1 : 0);
      if (totalLength + cost > OFFLINE_CACHE_LIMITS.characters) continue;
      bootChunks.push(chunk);
      totalLength += cost;
      totalQueries++;
    } else {
      const overhead = warmChunks.length === 0 ? warmOverhead : 1;
      const cost = chunk.length + overhead;
      if (totalLength + cost > OFFLINE_CACHE_LIMITS.characters) continue;
      warmChunks.push(chunk);
      totalLength += cost;
      totalQueries++;
    }
  }

  const boot =
    bootChunks.length > 0 || client.clientState.mutations.length > 0
      ? bootPrefix + bootChunks.join(",") + suffix
      : undefined;
  const warm =
    warmChunks.length > 0
      ? warmPrefix + warmChunks.join(",") + suffix
      : undefined;

  return { boot, warm };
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
  restoreClientForScope: (
    scope: string,
    options?: { tier?: OfflineCacheTier },
  ) => PersistedClient | undefined;
  restoreBootClientForScope: (scope: string) => PersistedClient | undefined;
  restoreWarmClientForScope: (scope: string) => PersistedClient | undefined;
  ensureWarmCacheHydrated: (client: QueryClient, scope: string) => boolean;
  removeScope: (scope: string | null) => void;
  markDirty: () => void;
  subscribeQueryClient: (client: QueryClient) => () => void;
};

let registeredPersister: OfflinePersister | null = null;

export function registerOfflinePersister(
  persister: OfflinePersister | null,
): void {
  registeredPersister = persister;
}

/**
 * Hydrate the `:warm` offline cache tier for `scope` at most once per active
 * scope session. No-ops if `scope` is no longer active or already hydrated.
 */
export function ensureWarmCacheHydrated(
  queryClient: QueryClient,
  scope: string,
  persister: OfflinePersister | null = registeredPersister,
): boolean {
  return persister?.ensureWarmCacheHydrated(queryClient, scope) ?? false;
}

interface TierFingerprints {
  boot: string;
  warm: string;
  combined: string;
}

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
  let pendingFingerprints: TierFingerprints | undefined;
  let writtenFingerprint: string | undefined;
  let writtenBootFingerprint: string | undefined;
  let writtenWarmFingerprint: string | undefined;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let cancelIdle: (() => void) | undefined;
  const identities = new WeakMap<object, number>();
  let nextIdentity = 0;
  const hydratedWarmScopes = new Set<string>();
  const pendingLegacyWarm = new Map<string, PersistedClient>();
  const cleanedLegacyKeys = new Set<string>();
  let isHydratingWarm = false;

  const activeKey = (): string | null => {
    if (scopeMode === "unscoped") return OFFLINE_CACHE_KEY;
    if (!activeScope) return null;
    return offlineCacheKeyForScope(activeScope);
  };

  const tierFingerprints = (client: PersistedClient): TierFingerprints => {
    const bootQueries: string[] = [];
    const warmQueries: string[] = [];
    for (const query of candidates(client, Date.now(), order)) {
      const data = query.state.data;
      let identity: string | number;
      if (data !== null && typeof data === "object") {
        if (!identities.has(data)) identities.set(data, ++nextIdentity);
        identity = identities.get(data)!;
      } else identity = JSON.stringify(data) ?? "undefined";
      const entry = `${query.queryHash}:${query.state.dataUpdatedAt}:${identity}`;
      if (isBootTierQuery(query)) bootQueries.push(entry);
      else warmQueries.push(entry);
    }
    const boot =
      bootQueries.length > 0 || client.clientState.mutations.length > 0
        ? client.buster +
          JSON.stringify([bootQueries, client.clientState.mutations])
        : "";
    const warm =
      warmQueries.length > 0 ? client.buster + JSON.stringify(warmQueries) : "";
    return { boot, warm, combined: `${boot}|${warm}` };
  };
  const cancel = () => {
    clearTimeout(quietTimer);
    clearTimeout(maxTimer);
    cancelIdle?.();
    quietTimer = undefined;
    maxTimer = undefined;
    cancelIdle = undefined;
  };
  const removeAllKeysForBase = (key: string) => {
    storage.removeItem(offlineCacheBootKey(key));
    storage.removeItem(offlineCacheWarmKey(key));
    storage.removeItem(key);
    pendingLegacyWarm.delete(key);
    cleanedLegacyKeys.delete(key);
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
    fps: TierFingerprints | undefined,
    preserveUnhydratedWarm: boolean,
  ) => {
    const { boot, warm } = serializeOfflineCacheTiers(
      client,
      Date.now(),
      order,
    );
    const bootKey = offlineCacheBootKey(key);
    const warmKey = offlineCacheWarmKey(key);
    try {
      if (!fps || fps.boot !== writtenBootFingerprint) {
        if (boot !== undefined) {
          storage.setItem(bootKey, boot);
          writtenBootFingerprint = fps?.boot ?? "";
        } else if (writtenBootFingerprint) {
          storage.removeItem(bootKey);
          writtenBootFingerprint = "";
        } else {
          writtenBootFingerprint = "";
        }
      }

      const warmUnhydrated =
        preserveUnhydratedWarm &&
        Boolean(activeScope) &&
        !hydratedWarmScopes.has(activeScope!);

      if (!fps || fps.warm !== writtenWarmFingerprint) {
        if (warm !== undefined) {
          if (!warmUnhydrated) {
            storage.setItem(warmKey, warm);
            writtenWarmFingerprint = fps?.warm ?? "";
          }
        } else if (writtenWarmFingerprint && !warmUnhydrated) {
          storage.removeItem(warmKey);
          writtenWarmFingerprint = "";
        } else if (!preserveUnhydratedWarm) {
          writtenWarmFingerprint = "";
        }
      }

      if (!cleanedLegacyKeys.has(key) && !warmUnhydrated) {
        storage.removeItem(key);
        pendingLegacyWarm.delete(key);
        cleanedLegacyKeys.add(key);
      }

      writtenFingerprint = fps?.combined;
      pending = undefined;
      pendingFingerprints = undefined;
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
      pendingFingerprints = undefined;
      return;
    }
    if (dirty) {
      let client = produceDirtyClient();
      if (!client) {
        dirty = false;
        return;
      }
      const warmUnhydrated =
        scopeMode === "scoped" &&
        Boolean(activeScope) &&
        !hydratedWarmScopes.has(activeScope!);
      if (
        !client.clientState.queries.length &&
        !client.clientState.mutations.length
      ) {
        dirty = false;
        pending = undefined;
        pendingFingerprints = undefined;
        writtenFingerprint = undefined;
        writtenBootFingerprint = undefined;
        if (warmUnhydrated) {
          storage.removeItem(offlineCacheBootKey(key));
        } else {
          writtenWarmFingerprint = undefined;
          removeAllKeysForBase(key);
        }
        return;
      }
      let next = tierFingerprints(client);
      // If a warm-tier query settled before async :warm hydration ran, hydrate
      // the persisted :warm tier first (preserving fresher live queries) so the
      // flush merges instead of overwriting persisted libraries/series/items.
      if (warmUnhydrated && next.warm !== "" && boundClient && activeScope) {
        if (ensureWarmHydrated(boundClient, activeScope)) {
          const merged = produceDirtyClient();
          if (merged) {
            client = merged;
            next = tierFingerprints(client);
          }
        }
      }
      if (next.combined === writtenFingerprint) {
        dirty = false;
        return;
      }
      writeSnapshot(key, client, next, scopeMode === "scoped");
      return;
    }
    if (!pending) return;
    writeSnapshot(key, pending, pendingFingerprints, false);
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
  const restoreSingleKey = (
    storageKey: string,
  ): PersistedClient | undefined => {
    const value = storage.getItem(storageKey);
    if (!value) return undefined;
    try {
      // Legacy caches migrate once; future writes/reads are capped at 1M.
      if (value.length > 8 * OFFLINE_CACHE_LIMITS.characters) {
        storage.removeItem(storageKey);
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
      const now = Date.now();
      if (value.length > OFFLINE_CACHE_LIMITS.characters) {
        const bounded = serializeOfflineCache(client, now, order);
        return bounded ? (JSON.parse(bounded) as PersistedClient) : undefined;
      }
      if (client.clientState.queries.length > OFFLINE_CACHE_LIMITS.queries) {
        return {
          ...client,
          clientState: {
            ...client.clientState,
            queries: candidates(client, now, order)
              .slice(0, OFFLINE_CACHE_LIMITS.queries)
              .map((query) => boundedQuery(query as Query)),
          },
        };
      }
      // Fast path: snapshots within limits were already sorted and bounded when
      // written; only filter expired/disallowed entries without re-sorting or
      // deep-cloning every query object.
      const queries = client.clientState.queries.filter((query) =>
        eligible(query as Query, now),
      );
      return {
        ...client,
        clientState: {
          ...client.clientState,
          queries,
        },
      };
    } catch {
      storage.removeItem(storageKey);
      return undefined;
    }
  };
  const splitLegacyClient = (client: PersistedClient) => {
    const bootQueries: PersistedClient["clientState"]["queries"] = [];
    const warmQueries: PersistedClient["clientState"]["queries"] = [];
    for (const query of client.clientState.queries) {
      if (isBootTierQuery(query)) bootQueries.push(query);
      else warmQueries.push(query);
    }
    const bootClient: PersistedClient | undefined =
      bootQueries.length > 0 || client.clientState.mutations.length > 0
        ? {
            ...client,
            clientState: {
              mutations: client.clientState.mutations,
              queries: bootQueries,
            },
          }
        : undefined;
    const warmClient: PersistedClient | undefined =
      warmQueries.length > 0
        ? {
            ...client,
            clientState: {
              mutations: [],
              queries: warmQueries,
            },
          }
        : undefined;
    return { bootClient, warmClient };
  };
  const restoreBootFromKey = (key: string): PersistedClient | undefined => {
    const boot = restoreSingleKey(offlineCacheBootKey(key));
    if (boot) return boot;
    // Only check warm/legacy if :boot is missing (keeps normal cold boot from
    // ever allocating or reading the larger :warm string).
    if (storage.getItem(offlineCacheWarmKey(key)) !== null) return undefined;
    const legacy = restoreSingleKey(key);
    if (!legacy) return undefined;
    const { bootClient, warmClient } = splitLegacyClient(legacy);
    if (warmClient) pendingLegacyWarm.set(key, warmClient);
    else pendingLegacyWarm.delete(key);
    return bootClient;
  };
  const restoreWarmFromKey = (key: string): PersistedClient | undefined => {
    const stashed = pendingLegacyWarm.get(key);
    if (stashed) {
      pendingLegacyWarm.delete(key);
      return stashed;
    }
    const warm = restoreSingleKey(offlineCacheWarmKey(key));
    if (warm) return warm;
    if (storage.getItem(offlineCacheBootKey(key)) !== null) return undefined;
    const legacy = restoreSingleKey(key);
    if (!legacy) return undefined;
    return splitLegacyClient(legacy).warmClient;
  };
  const restoreFromKey = (
    key: string,
    tier: OfflineCacheTier = "all",
  ): PersistedClient | undefined => {
    if (tier === "boot") return restoreBootFromKey(key);
    if (tier === "warm") return restoreWarmFromKey(key);
    const boot = restoreSingleKey(offlineCacheBootKey(key));
    const warm = restoreSingleKey(offlineCacheWarmKey(key));
    if (boot && warm) {
      return {
        timestamp: Math.max(boot.timestamp, warm.timestamp),
        buster: boot.buster,
        clientState: {
          mutations: boot.clientState.mutations,
          queries: [...boot.clientState.queries, ...warm.clientState.queries],
        },
      };
    }
    if (boot) return boot;
    if (warm) return warm;
    return restoreSingleKey(key);
  };
  const removeClient = () => {
    cancel();
    dirty = false;
    pending = undefined;
    pendingFingerprints = undefined;
    writtenFingerprint = undefined;
    writtenBootFingerprint = undefined;
    writtenWarmFingerprint = undefined;
    if (activeScope) hydratedWarmScopes.delete(activeScope);
    const key = activeKey();
    if (key) removeAllKeysForBase(key);
  };
  const setActiveScope = (scope: string | null) => {
    scopeMode = "scoped";
    if (activeScope === scope) return;
    if (activeScope) hydratedWarmScopes.delete(activeScope);
    cancel();
    activeScope = scope;
    dirty = false;
    pending = undefined;
    pendingFingerprints = undefined;
    writtenFingerprint = undefined;
    writtenBootFingerprint = undefined;
    writtenWarmFingerprint = undefined;
  };
  const removeScope = (scope: string | null) => {
    const key = offlineCacheKeyForScope(scope);
    if (scope !== null) hydratedWarmScopes.delete(scope);
    if (
      (scope === null && scopeMode === "unscoped") ||
      (scope !== null && scope === activeScope)
    ) {
      cancel();
      dirty = false;
      pending = undefined;
      pendingFingerprints = undefined;
      writtenFingerprint = undefined;
      writtenBootFingerprint = undefined;
      writtenWarmFingerprint = undefined;
    }
    removeAllKeysForBase(key);
  };
  const ensureWarmHydrated = (client: QueryClient, scope: string): boolean => {
    if (!scope) return false;
    if (scopeMode === "scoped" && activeScope !== scope) return false;
    if (hydratedWarmScopes.has(scope)) return false;
    hydratedWarmScopes.add(scope);
    const warm = restoreWarmFromKey(offlineCacheKeyForScope(scope));
    if (!warm?.clientState?.queries.length) return false;
    isHydratingWarm = true;
    try {
      hydrate(client, warm.clientState);
    } finally {
      isHydratingWarm = false;
    }
    return true;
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
      const next = tierFingerprints(client);
      if (next.combined === writtenFingerprint) {
        cancel();
        pending = undefined;
        pendingFingerprints = undefined;
        return;
      }
      pending = client;
      if (next.combined === pendingFingerprints?.combined) return; // Fetch-state events do not reset quiet time.
      pendingFingerprints = next;
      schedule();
    },
    restoreClient() {
      const key = activeKey();
      if (!key) return undefined;
      const restored = restoreFromKey(key, "all");
      if (!restored) {
        cancel();
        dirty = false;
        pending = undefined;
        pendingFingerprints = undefined;
        writtenFingerprint = undefined;
        writtenBootFingerprint = undefined;
        writtenWarmFingerprint = undefined;
      }
      return restored;
    },
    restoreClientForScope(
      scope: string,
      restoreOptions?: { tier?: OfflineCacheTier },
    ) {
      return restoreFromKey(
        offlineCacheKeyForScope(scope),
        restoreOptions?.tier ?? "all",
      );
    },
    restoreBootClientForScope(scope: string) {
      return restoreFromKey(offlineCacheKeyForScope(scope), "boot");
    },
    restoreWarmClientForScope(scope: string) {
      return restoreFromKey(offlineCacheKeyForScope(scope), "warm");
    },
    ensureWarmCacheHydrated: ensureWarmHydrated,
    removeClient,
    setActiveScope,
    getActiveScope: () => activeScope,
    removeScope,
    markDirty,
    subscribeQueryClient(client: QueryClient) {
      boundClient = client;
      return client.getQueryCache().subscribe((event) => {
        if (isHydratingWarm) return;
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
