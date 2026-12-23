import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import {
  getDisplayPreferencesApi,
  getItemsApi,
} from "@jellyfin/sdk/lib/utils/api";

/**
 * The discovery lists the media server works out for every member
 * (`justwatch-home.sh` on Unraid, the same lists WeaselPlex TV reads): item
 * ids in ranked order, comma-separated, one display-preferences key per list.
 * Home's rows live in `justwatch-home`; the streaming service pages' POPULAR /
 * TRENDING / TOP 10 in `justwatch-streaming`.
 */
export const JUSTWATCH_HOME_PREFS = "justwatch-home";
export const JUSTWATCH_STREAMING_PREFS = "justwatch-streaming";
const PREFS_CLIENT = "WeaselPlex";

/**
 * `justwatch-home`'s map of streaming collections to the codes that key their
 * lists (`<collectionId>=<code>`, comma-separated; owner, 2026-10-16), so a
 * service added on the server gets its lists without an app release.
 */
export const SERVICE_CODES_KEY = "service_codes";

/** Ids per request, so the URL stays short. */
const IDS_PER_REQUEST = 50;
/** Extra ids fetched beyond a row's visible size in case some are hidden for a member. */
const RANKED_FETCH_BUFFER = 10;

/**
 * Home's four server-made rows, as on the TV (`JustWatchHomeList.kt`, Nov 3): the list
 * key, how many cards, the kicker and title (i18n keys) and the rule colour.
 */
export const JUSTWATCH_HOME_ROWS = [
  {
    key: "trending_movies",
    size: 25,
    kicker: "home.kicker_trending",
    title: "home.kicker_movies",
    accent: "movie",
  },
  {
    key: "trending_shows",
    size: 25,
    kicker: "home.kicker_trending",
    title: "home.kicker_tv_shows",
    accent: "show",
  },
  {
    key: "recently_released",
    size: 25,
    kicker: "home.kicker_90_days",
    title: "home.recently_released",
    accent: "movie",
  },
  {
    key: "movie_roulette",
    size: 25,
    kicker: "home.kicker_movie",
    title: "home.roulette",
    accent: "movie",
  },
] as const;

export type JustWatchRowSpec = {
  readonly key: string;
  readonly size: number;
};

/** The lists are read once for all of a page's rows and reused this long, as on the TV. */
const REUSE_FOR_MS = 5 * 60 * 1000;
const cache = new Map<
  string,
  { at: number; lists: Promise<Record<string, string[]>> }
>();
const batchedHomeCache = new Map<
  string,
  { at: number; rows: Promise<Record<string, BaseItemDto[]>> }
>();

/** Clear cached JustWatch preferences & batched Home rows (e.g. pull-to-refresh). */
export function clearJustWatchCache(basePath?: string, userId?: string): void {
  if (!basePath && !userId) {
    cache.clear();
    batchedHomeCache.clear();
    return;
  }
  const prefix = `${basePath ?? ""}|${userId ?? ""}|`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
  for (const key of batchedHomeCache.keys()) {
    if (key.startsWith(prefix)) batchedHomeCache.delete(key);
  }
}

/**
 * Forget Home's cached JustWatch cards, keeping the ranked lists. The cards
 * carry watched marks, so they go stale when anything is played.
 */
export function clearJustWatchItems(): void {
  batchedHomeCache.clear();
}

/** [loadJustWatchLists], shared by every row that reads the same member's lists. */
export function cachedJustWatchLists(
  api: Api,
  userId: string,
  prefsId: string,
): Promise<Record<string, string[]>> {
  const key = `${api.basePath}|${userId}|${prefsId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < REUSE_FOR_MS) return hit.lists;
  const lists = loadJustWatchLists(api, userId, prefsId);
  cache.set(key, { at: Date.now(), lists });
  // A failed read is tried again next time
  lists.catch(() => {
    if (cache.get(key)?.lists === lists) cache.delete(key);
  });
  return lists;
}

/** A member's saved lists in [prefsId]: list key -> ids in ranked order. */
export async function loadJustWatchLists(
  api: Api,
  userId: string,
  prefsId: string,
  signal?: AbortSignal,
): Promise<Record<string, string[]>> {
  const response = await getDisplayPreferencesApi(api).getDisplayPreferences(
    { displayPreferencesId: prefsId, userId, client: PREFS_CLIENT },
    { signal },
  );
  const prefs = response.data.CustomPrefs ?? {};
  const lists: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(prefs)) {
    if (typeof value !== "string" || key === "updated") continue;
    lists[key] =
      key === SERVICE_CODES_KEY
        ? value
            .split(",")
            .map((pair) => pair.trim())
            .filter(Boolean)
        : value.split(",").filter((id) => /^[0-9a-f]{32}$/i.test(id));
  }
  return lists;
}

const collectionKey = (id: string) => id.replace(/-/g, "").toLowerCase();

/**
 * The server's streaming collection codes by collection id (no dashes, lower
 * case, as the TV holds UUIDs), from the `service_codes` pairs. `null` when
 * the server doesn't send any (an older job, or before its first run): then
 * the app's built-in table applies.
 */
export function parseServiceCodes(
  pairs: readonly string[] | undefined,
): Map<string, string> | null {
  if (!pairs?.length) return null;
  const codes = new Map<string, string>();
  for (const pair of pairs) {
    const split = pair.indexOf("=");
    const id = pair.slice(0, split).trim();
    const code = pair.slice(split + 1).trim();
    if (split > 0 && id && code) codes.set(collectionKey(id), code);
  }
  return codes;
}

/** The code that keys a collection's lists in the server's mapping, if it has one. */
export function serverServiceCode(
  codes: ReadonlyMap<string, string>,
  collectionId: string | null | undefined,
): string | null {
  return collectionId ? (codes.get(collectionKey(collectionId)) ?? null) : null;
}

/** The member's `service_codes`, from the same cached `justwatch-home` read as Home's rows. */
export async function cachedServiceCodes(
  api: Api,
  userId: string,
): Promise<Map<string, string> | null> {
  const lists = await cachedJustWatchLists(api, userId, JUSTWATCH_HOME_PREFS);
  return parseServiceCodes(lists[SERVICE_CODES_KEY]);
}

async function fetchItemsChunked(
  api: Api,
  userId: string,
  ids: readonly string[],
  byId: Map<string, BaseItemDto>,
  signal?: AbortSignal,
): Promise<void> {
  if (ids.length === 0) return;
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
    chunks.push(ids.slice(i, i + IDS_PER_REQUEST));
  }
  const pages = await Promise.all(
    chunks.map((chunk) =>
      getItemsApi(api).getItems(
        {
          userId,
          ids: chunk,
          imageTypeLimit: 1,
          enableImageTypes: ["Primary", "Backdrop", "Thumb"],
          fields: ["PrimaryImageAspectRatio"],
          enableTotalRecordCount: false,
        },
        { signal },
      ),
    ),
  );
  for (const page of pages) {
    for (const item of page.data.Items ?? []) {
      if (item.Id) byId.set(collectionKey(item.Id), item);
    }
  }
}

function projectRanked(
  ids: readonly string[],
  byId: ReadonlyMap<string, BaseItemDto>,
  size: number,
): BaseItemDto[] {
  const result: BaseItemDto[] = [];
  for (const id of ids) {
    const item = byId.get(collectionKey(id));
    if (item !== undefined) {
      result.push(item);
      if (result.length >= size) break;
    }
  }
  return result;
}

/**
 * The items for [ids] as the member sees them (anything they can't see drops
 * out), in ranked order, at most [size] of them.
 *
 * Slices to `size + 10` before 50-ID chunking so lists with >50 server IDs
 * avoid unnecessary multi-chunk fetches; falls back to remaining IDs only if
 * fewer than `size` items were visible to the member.
 */
export async function loadRankedItems(
  api: Api,
  userId: string,
  ids: readonly string[],
  size: number,
  signal?: AbortSignal,
): Promise<BaseItemDto[]> {
  if (ids.length === 0 || size <= 0) return [];
  const initialLimit = Math.min(ids.length, size + RANKED_FETCH_BUFFER);
  const byId = new Map<string, BaseItemDto>();
  await fetchItemsChunked(
    api,
    userId,
    ids.slice(0, initialLimit),
    byId,
    signal,
  );
  let ranked = projectRanked(ids.slice(0, initialLimit), byId, size);
  if (ranked.length < size && initialLimit < ids.length) {
    await fetchItemsChunked(api, userId, ids.slice(initialLimit), byId, signal);
    ranked = projectRanked(ids, byId, size);
  }
  return ranked;
}

/**
 * Fetch multiple JustWatch rows in one deduplicated batch of `/Items?ids=...`
 * calls instead of one request per row (Home's movie rows overlap heavily).
 * Slices each row to `size + 10` before deduplicating & chunking by 50 IDs,
 * and falls back only for rows where >10 items were hidden from the member.
 */
export async function loadBatchedJustWatchItems(
  api: Api,
  userId: string,
  lists: Readonly<Record<string, readonly string[]>>,
  rows: readonly JustWatchRowSpec[],
  signal?: AbortSignal,
): Promise<Record<string, BaseItemDto[]>> {
  const initialIds: string[] = [];
  const requested = new Set<string>();
  const rowSlices = rows.map((row) => {
    const allIds = lists[row.key] ?? [];
    const limit =
      row.size > 0
        ? Math.min(allIds.length, row.size + RANKED_FETCH_BUFFER)
        : 0;
    const head = allIds.slice(0, limit);
    for (const id of head) {
      const normalized = collectionKey(id);
      if (!requested.has(normalized)) {
        requested.add(normalized);
        initialIds.push(id);
      }
    }
    return { row, allIds, limit };
  });

  const byId = new Map<string, BaseItemDto>();
  await fetchItemsChunked(api, userId, initialIds, byId, signal);

  const overflowIds: string[] = [];
  for (const { row, allIds, limit } of rowSlices) {
    if (limit >= allIds.length || row.size <= 0) continue;
    const initialRanked = projectRanked(allIds.slice(0, limit), byId, row.size);
    if (initialRanked.length < row.size) {
      for (const id of allIds.slice(limit)) {
        const normalized = collectionKey(id);
        if (!requested.has(normalized)) {
          requested.add(normalized);
          overflowIds.push(id);
        }
      }
    }
  }
  if (overflowIds.length > 0) {
    await fetchItemsChunked(api, userId, overflowIds, byId, signal);
  }

  const out: Record<string, BaseItemDto[]> = {};
  for (const { row, allIds } of rowSlices) {
    out[row.key] = row.size > 0 ? projectRanked(allIds, byId, row.size) : [];
  }
  return out;
}

/**
 * Deduplicated, per-server & per-user cached loader for Home's 4 JustWatch
 * rows so all 4 rows share a single `justwatch-home` prefs call and one
 * batched `/Items?ids=...` fetch.
 */
export function cachedBatchedJustWatchHomeRows(
  api: Api,
  userId: string,
  rows: readonly JustWatchRowSpec[] = JUSTWATCH_HOME_ROWS,
): Promise<Record<string, BaseItemDto[]>> {
  const signature = rows.map((r) => `${r.key}:${r.size}`).join(",");
  const key = `${api.basePath}|${userId}|${signature}`;
  const hit = batchedHomeCache.get(key);
  if (hit && Date.now() - hit.at < REUSE_FOR_MS) return hit.rows;
  const pending = cachedJustWatchLists(api, userId, JUSTWATCH_HOME_PREFS).then(
    (lists) => loadBatchedJustWatchItems(api, userId, lists, rows),
  );
  batchedHomeCache.set(key, { at: Date.now(), rows: pending });
  pending.catch(() => {
    if (batchedHomeCache.get(key)?.rows === pending) {
      batchedHomeCache.delete(key);
    }
  });
  return pending;
}

/** Read a single row from the shared batched Home JustWatch loader. */
export async function cachedBatchedJustWatchHomeRow(
  api: Api,
  userId: string,
  rowKey: string,
  rows: readonly JustWatchRowSpec[] = JUSTWATCH_HOME_ROWS,
): Promise<BaseItemDto[]> {
  const all = await cachedBatchedJustWatchHomeRows(api, userId, rows);
  return all[rowKey] ?? [];
}
