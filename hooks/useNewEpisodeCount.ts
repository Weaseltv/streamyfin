import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { InteractionManager } from "react-native";
import { Freshness } from "@/constants/queryFreshness";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  countNewEpisodes,
  hasNewEpisodeCount,
  NEW_EPISODE_COUNT_ROOT,
} from "@/utils/jellyfin/showCards";
import { storage } from "@/utils/mmkv";

const STORAGE_PREFIX = "newEpisodeCounts:v1:";
const MAX_PERSISTED_ENTRIES = 120;
const MAX_CONCURRENT_REQUESTS = 3;
const INTERACTION_SETTLE_DELAY_MS = 100;

type PersistedEntry = { dateCreated: string; count: number };
type PersistedMap = Record<string, PersistedEntry>;

const memoryCache = new Map<string, PersistedMap>();

function storageKeyFor(
  basePath: string | null | undefined,
  userId: string | null | undefined,
): string | null {
  if (!basePath || !userId) return null;
  return `${STORAGE_PREFIX}${basePath.replace(/\/+$/, "")}::${userId}`;
}

function readPersistedMap(key: string): PersistedMap {
  const existing = memoryCache.get(key);
  if (existing) return existing;
  try {
    const raw = storage.getString(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const clean: PersistedMap = {};
        for (const [id, entry] of Object.entries(parsed)) {
          if (
            entry &&
            typeof entry === "object" &&
            typeof (entry as PersistedEntry).dateCreated === "string" &&
            typeof (entry as PersistedEntry).count === "number"
          ) {
            clean[id] = entry as PersistedEntry;
          }
        }
        memoryCache.set(key, clean);
        return clean;
      }
    }
  } catch {
    // Ignore corrupt persisted count map.
  }
  const empty: PersistedMap = {};
  memoryCache.set(key, empty);
  return empty;
}

function readCachedCount(
  basePath: string | null | undefined,
  userId: string | null | undefined,
  itemId: string | null | undefined,
  dateCreated: string | null | undefined,
): number | undefined {
  if (!itemId || !dateCreated) return undefined;
  const key = storageKeyFor(basePath, userId);
  if (!key) return undefined;
  const entry = readPersistedMap(key)[itemId];
  return entry && entry.dateCreated === dateCreated ? entry.count : undefined;
}

function writeCachedCount(
  basePath: string | null | undefined,
  userId: string | null | undefined,
  itemId: string,
  dateCreated: string | null | undefined,
  count: number,
): void {
  if (!dateCreated) return;
  const key = storageKeyFor(basePath, userId);
  if (!key) return;
  const map = readPersistedMap(key);
  // Refresh insertion order for simple FIFO/LRU bounding
  delete map[itemId];
  map[itemId] = { dateCreated, count };
  const keys = Object.keys(map);
  if (keys.length > MAX_PERSISTED_ENTRIES) {
    for (const staleKey of keys.slice(0, keys.length - MAX_PERSISTED_ENTRIES)) {
      delete map[staleKey];
    }
  }
  try {
    storage.set(key, JSON.stringify(map));
  } catch {
    // Ignore non-fatal storage failures.
  }
}

/** Clear persisted "N New" counts (e.g. on pull-to-refresh or sign-out). */
export function clearNewEpisodeCountCache(
  basePath?: string | null,
  userId?: string | null,
): void {
  const key = storageKeyFor(basePath, userId);
  if (key) {
    memoryCache.delete(key);
    try {
      storage.remove(key);
    } catch {
      // Ignore cleanup errors.
    }
    return;
  }
  for (const existingKey of memoryCache.keys()) {
    try {
      storage.remove(existingKey);
    } catch {
      // Ignore cleanup errors.
    }
  }
  memoryCache.clear();
}

// Bounded concurrency pool (max 3) so Wave-3 episode count lookups never starve
// above-the-fold poster image downloads.
let activeCount = 0;
const waiters: (() => void)[] = [];

function waitForInteractionsAndDelay(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      handle.cancel();
      if (timer !== undefined) clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const handle = InteractionManager.runAfterInteractions(() => {
      if (settled) return;
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, INTERACTION_SETTLE_DELAY_MS);
    });
  });
}

async function runPooled<T>(
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
): Promise<T> {
  await waitForInteractionsAndDelay(signal);
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const onAbort = () => {
      const idx = waiters.indexOf(start);
      if (idx >= 0) waiters.splice(idx, 1);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    const start = () => {
      signal?.removeEventListener("abort", onAbort);
      activeCount++;
      resolve();
    };
    if (activeCount < MAX_CONCURRENT_REQUESTS) {
      start();
    } else {
      waiters.push(start);
      signal?.addEventListener("abort", onAbort, { once: true });
    }
  });
  try {
    if (signal?.aborted) {
      throw signal.reason ?? new Error("Aborted");
    }
    return await work();
  } finally {
    activeCount--;
    waiters.shift()?.();
  }
}

/**
 * How many episodes a Recently Added Season or Series card's latest batch
 * holds ("26 New"). Keyed on `(item.Id, item.DateCreated)` and persisted per
 * user in MMKV so a card shows its last count in 0ms while the count itself is
 * read again via a max-3 concurrency pool after interactions.
 */
export function useNewEpisodeCount(
  item: Pick<BaseItemDto, "Id" | "Type" | "DateCreated">,
): number | undefined {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const basePath = api?.basePath;
  const userId = user?.Id;
  const itemId = item.Id;
  const dateCreated = item.DateCreated ?? null;
  const eligible = !!api && !!userId && !!itemId && hasNewEpisodeCount(item);

  const { data } = useQuery({
    queryKey: [NEW_EPISODE_COUNT_ROOT, basePath, userId, itemId, dateCreated],
    queryFn: ({ signal }) =>
      runPooled(signal, async () => {
        const count = await countNewEpisodes(async (startIndex, limit) => {
          const response = await getItemsApi(api!).getItems(
            {
              userId: userId!,
              parentId: itemId!,
              recursive: true,
              includeItemTypes: ["Episode"],
              fields: ["DateCreated"],
              sortBy: ["DateCreated"],
              sortOrder: ["Descending"],
              startIndex,
              limit,
              enableImages: false,
              enableUserData: false,
              enableTotalRecordCount: false,
            },
            { signal },
          );
          return (response.data.Items ?? []).map(
            (episode) => episode.DateCreated,
          );
        });
        if (!signal?.aborted) {
          writeCachedCount(basePath, userId, itemId!, dateCreated, count);
        }
        return count;
      }),
    initialData: () =>
      eligible
        ? readCachedCount(basePath, userId, itemId, dateCreated)
        : undefined,
    // The saved count only fills in until this run's first read: the card's
    // own date can lag behind the newest episode, so it can't prove the count.
    initialDataUpdatedAt: 0,
    enabled: eligible,
    staleTime: Freshness.libraryCount,
    gcTime: 30 * 60 * 1000,
    retry: 1,
  });
  return data;
}
