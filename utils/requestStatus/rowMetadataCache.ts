/**
 * Public TMDB catalog metadata LRU cache for Requests queue rows.
 *
 * Plan 5.3 Rule 3: strictly limited to public TMDB catalog fields (`title`,
 * `year`, `posterPath`, `availabilityDay`) — ZERO personal or request data.
 * Pure module: storage is injected so unit tests run under `bun test` without
 * React Native or MMKV.
 */
import type { RowMetadata } from "./metadata";

export const TMDB_ROW_META_KEY = "tmdb_row_meta_v1";
export const ROW_META_MAX_ENTRIES = 250;
export const ROW_META_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface RowMetadataStorage {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
}

export interface CachedRowMetadataEntry {
  data: RowMetadata;
  updatedAt: number;
}

interface StoredEntry {
  t?: string | null;
  y?: number | null;
  p?: string | null;
  a?: string | null;
  u: number;
}

const KEY_RE = /^(?:movie|tv):\d+$/;

const memoryCache = new WeakMap<
  RowMetadataStorage,
  Map<string, CachedRowMetadataEntry>
>();

export function rowMetadataCacheKey(
  type: string | null | undefined,
  tmdbId: number | null | undefined,
): string | null {
  if (
    typeof tmdbId !== "number" ||
    !Number.isSafeInteger(tmdbId) ||
    tmdbId <= 0
  ) {
    return null;
  }
  const normalizedType =
    type === "tv" ? "tv" : type === "movie" ? "movie" : null;
  if (!normalizedType) return null;
  return `${normalizedType}:${tmdbId}`;
}

/** Strictly copy only the 4 public TMDB fields — never persist personal/request data. */
function sanitizeRowMetadata(raw: RowMetadata): RowMetadata {
  return {
    title: typeof raw.title === "string" ? raw.title : null,
    year:
      typeof raw.year === "number" && Number.isFinite(raw.year)
        ? raw.year
        : null,
    posterPath: typeof raw.posterPath === "string" ? raw.posterPath : null,
    availabilityDay:
      typeof raw.availabilityDay === "string" ? raw.availabilityDay : null,
  };
}

function loadMap(
  storage: RowMetadataStorage,
  now: number,
): Map<string, CachedRowMetadataEntry> {
  const existing = memoryCache.get(storage);
  if (existing) return existing;

  const map = new Map<string, CachedRowMetadataEntry>();
  try {
    const raw = storage.getString(TMDB_ROW_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(
          parsed as Record<string, unknown>,
        )) {
          if (!KEY_RE.test(key) || !value || typeof value !== "object")
            continue;
          const v = value as Partial<StoredEntry>;
          if (typeof v.u !== "number" || !Number.isFinite(v.u)) continue;
          if (now - v.u > ROW_META_TTL_MS) continue;
          map.set(key, {
            data: sanitizeRowMetadata({
              title: v.t ?? null,
              year: v.y ?? null,
              posterPath: v.p ?? null,
              availabilityDay: v.a ?? null,
            }),
            updatedAt: v.u,
          });
        }
      }
    }
  } catch {
    // Ignore malformed cache; rebuilt on next metadata write.
  }

  while (map.size > ROW_META_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  memoryCache.set(storage, map);
  return map;
}

function persistMap(
  storage: RowMetadataStorage,
  map: Map<string, CachedRowMetadataEntry>,
  now: number,
): void {
  const out: Record<string, StoredEntry> = {};
  for (const [key, entry] of map.entries()) {
    if (now - entry.updatedAt > ROW_META_TTL_MS) {
      map.delete(key);
      continue;
    }
    const stored: StoredEntry = { u: entry.updatedAt };
    if (entry.data.title != null) stored.t = entry.data.title;
    if (entry.data.year != null) stored.y = entry.data.year;
    if (entry.data.posterPath != null) stored.p = entry.data.posterPath;
    if (entry.data.availabilityDay != null)
      stored.a = entry.data.availabilityDay;
    out[key] = stored;
  }
  try {
    storage.set(TMDB_ROW_META_KEY, JSON.stringify(out));
  } catch {
    // Cache persistence is best-effort.
  }
}

export function getCachedRowMetadataEntry(
  storage: RowMetadataStorage,
  type: string | null | undefined,
  tmdbId: number | null | undefined,
  now = Date.now(),
): CachedRowMetadataEntry | undefined {
  const key = rowMetadataCacheKey(type, tmdbId);
  if (!key) return undefined;
  const map = loadMap(storage, now);
  const entry = map.get(key);
  if (!entry) return undefined;
  if (now - entry.updatedAt > ROW_META_TTL_MS) {
    map.delete(key);
    return undefined;
  }
  return entry;
}

export function getCachedRowMetadata(
  storage: RowMetadataStorage,
  type: string | null | undefined,
  tmdbId: number | null | undefined,
  now = Date.now(),
): RowMetadata | undefined {
  return getCachedRowMetadataEntry(storage, type, tmdbId, now)?.data;
}

export function hasFreshRowMetadata(
  storage: RowMetadataStorage,
  type: string | null | undefined,
  tmdbId: number | null | undefined,
  now = Date.now(),
): boolean {
  return getCachedRowMetadataEntry(storage, type, tmdbId, now) !== undefined;
}

export function setCachedRowMetadata(
  storage: RowMetadataStorage,
  type: string | null | undefined,
  tmdbId: number | null | undefined,
  metadata: RowMetadata,
  now = Date.now(),
): void {
  const key = rowMetadataCacheKey(type, tmdbId);
  if (!key) return;
  const map = loadMap(storage, now);
  const clean = sanitizeRowMetadata(metadata);
  map.delete(key);
  map.set(key, { data: clean, updatedAt: now });
  while (map.size > ROW_META_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  persistMap(storage, map, now);
}

export function setCachedRowMetadataBatch(
  storage: RowMetadataStorage,
  entries: ReadonlyArray<{
    type: string | null | undefined;
    tmdbId: number | null | undefined;
    metadata: RowMetadata;
  }>,
  now = Date.now(),
): void {
  if (entries.length === 0) return;
  const map = loadMap(storage, now);
  let mutated = false;
  for (const item of entries) {
    const key = rowMetadataCacheKey(item.type, item.tmdbId);
    if (!key) continue;
    map.delete(key);
    map.set(key, {
      data: sanitizeRowMetadata(item.metadata),
      updatedAt: now,
    });
    mutated = true;
  }
  if (!mutated) return;
  while (map.size > ROW_META_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  persistMap(storage, map, now);
}
