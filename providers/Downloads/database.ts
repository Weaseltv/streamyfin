import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { writeInfoLog } from "@/utils/log";
import { storage } from "@/utils/mmkv";
import { withoutMissingVideos } from "./missingVideos";
import type {
  DownloadedItem,
  DownloadedSeason,
  DownloadsDatabase,
} from "./types";
import { filePathToUri } from "./utils";

const DOWNLOADS_DATABASE_KEY = "downloads.v2.json";
const OLD_DOWNLOADS_USER_KEY = "downloads.oldProgressUserId";

// Performance optimization: Cache the parsed database to avoid repeated JSON.parse calls
let cachedDb: DownloadsDatabase | null = null;
let cacheVersion = 0;

// Performance optimization: Cache the flattened items array
let cachedItems: DownloadedItem[] | null = null;
let itemsCacheVersion = -1;

// Performance optimization: Index for O(1) item lookups by ID
let itemIndex: Map<string, DownloadedItem> | null = null;
let indexCacheVersion = -1;

/** Whose watched marks and positions the downloads show. */
let downloadsUserId: string | undefined;
/** The person `cachedDb` was last prepared for. */
let cachedDbUserId: string | undefined;

/**
 * Whose progress the downloads from before the app kept people apart hold: the
 * last person signed in, because that version synced them with that person.
 * Read as the app starts, since asking who's watching signs that person out.
 */
const oldDownloadsUserId = ((): string | undefined => {
  let userId: string | undefined;
  try {
    userId = storage.getString(OLD_DOWNLOADS_USER_KEY);
    const lastUser = userId ? undefined : storage.getString("user");
    if (lastUser) {
      userId = JSON.parse(lastUser).Id;
      if (userId) storage.set(OLD_DOWNLOADS_USER_KEY, userId);
    }
  } catch {
    // The storage is full or the last user unreadable: go by what was read.
  }
  return userId;
})();

/**
 * Everyone on the phone shares the downloads, but not what they have watched.
 * Call this when another profile opens.
 */
export function setDownloadsUser(userId: string | undefined): void {
  if (downloadsUserId === userId) return;
  downloadsUserId = userId;
  cachedDbUserId = undefined;
  cachedItems = null;
  itemIndex = null;
  cacheVersion++;
}

export function getDownloadsUser(): string | undefined {
  return downloadsUserId;
}

/** The download with this person's watched mark and position in `item.UserData`. */
function withProgressOf(
  userId: string | undefined,
  download: DownloadedItem,
): DownloadedItem {
  if (!userId || download.progressUserId === userId) return download;
  const owner = download.progressUserId ?? oldDownloadsUserId;
  if (owner === userId) return { ...download, progressUserId: userId };
  const { [userId]: progress, ...others } = download.otherProgress ?? {};
  return {
    ...download,
    item: {
      ...download.item,
      UserData: progress ?? {
        Played: false,
        PlaybackPositionTicks: 0,
        PlayedPercentage: 0,
      },
    },
    progressUserId: userId,
    otherProgress: owner
      ? { ...others, [owner]: download.item.UserData }
      : others,
  };
}

function showProgressOf(userId: string, db: DownloadsDatabase): void {
  const groups = [
    db.movies,
    db.other ?? {},
    ...Object.values(db.series).flatMap((series) =>
      Object.values(series.seasons).map((season) => season.episodes),
    ),
  ];
  let changed = false;
  for (const group of groups) {
    for (const [key, download] of Object.entries(group)) {
      group[key] = withProgressOf(userId, download);
      if (group[key] !== download) changed = true;
    }
  }
  if (!changed) return;
  try {
    storage.set(DOWNLOADS_DATABASE_KEY, JSON.stringify(db));
  } catch {
    // Nothing is lost: the stored list still says whose progress it holds.
  }
}

/** Unsure (an unreadable path) counts as still there. */
function videoIsMissing(item: DownloadedItem): boolean {
  try {
    if (!item.videoFilePath) return false;
    if (new File(filePathToUri(item.videoFilePath)).exists) return false;
    return !(
      item.videoFileName && new File(Paths.document, item.videoFileName).exists
    );
  } catch {
    return false;
  }
}

/**
 * A phone transfer can copy this list without the videos. On Android an entry
 * whose video is gone is left out, so the title streams and can be downloaded
 * again instead of failing to play. The stored list only changes with the next
 * download or removal.
 */
function readStoredDatabase(file: string): DownloadsDatabase {
  const stored = JSON.parse(file) as DownloadsDatabase;
  if (Platform.OS !== "android") return stored;
  const { db, missing } = withoutMissingVideos(stored, videoIsMissing);
  if (missing > 0) {
    writeInfoLog(`Left out ${missing} downloads whose video file is missing`);
  }
  return db;
}

/**
 * Get the downloads database from storage
 * PERFORMANCE: Caches the parsed database to avoid repeated JSON.parse calls.
 * NOTE: Returns the shared cached instance — do NOT mutate it directly. Go
 * through addDownloadedItem/updateDownloadedItem/removeDownloadedItem so
 * saveDownloadsDatabase() runs and the derived caches stay consistent.
 */
export function getDownloadsDatabase(): DownloadsDatabase {
  if (cachedDb === null) {
    // Parse from storage and cache the result
    const file = storage.getString(DOWNLOADS_DATABASE_KEY);
    cachedDb = file
      ? readStoredDatabase(file)
      : { movies: {}, series: {}, other: {} };
    cachedDbUserId = undefined;
  }
  if (downloadsUserId && cachedDbUserId !== downloadsUserId) {
    showProgressOf(downloadsUserId, cachedDb);
    cachedDbUserId = downloadsUserId;
  }
  return cachedDb;
}

/**
 * Save the downloads database to storage
 * PERFORMANCE: Updates cache and invalidates derived caches
 */
export function saveDownloadsDatabase(db: DownloadsDatabase): void {
  // Drop every cache before saving. Callers change the cached database itself,
  // so if saving throws, the next read has to come from what is really stored.
  cachedDb = null;
  cachedItems = null;
  itemIndex = null;
  cacheVersion++;
  storage.set(DOWNLOADS_DATABASE_KEY, JSON.stringify(db));
  // Update the cache with the new database
  cachedDb = db;
}

/**
 * Get all downloaded items as a flat array
 * PERFORMANCE: Caches the flattened array to avoid rebuilding on every call
 */
export function getAllDownloadedItems(): DownloadedItem[] {
  // Return cached items if available and up-to-date
  if (cachedItems !== null && itemsCacheVersion === cacheVersion) {
    return cachedItems;
  }

  // Build the items array from the database
  const db = getDownloadsDatabase();
  const items: DownloadedItem[] = [];

  for (const movie of Object.values(db.movies)) {
    items.push(movie);
  }

  for (const series of Object.values(db.series)) {
    for (const season of Object.values(series.seasons)) {
      for (const episode of Object.values(season.episodes)) {
        items.push(episode);
      }
    }
  }

  if (db.other) {
    for (const item of Object.values(db.other)) {
      items.push(item);
    }
  }

  // Cache the result
  cachedItems = items;
  itemsCacheVersion = cacheVersion;

  return items;
}

/**
 * Build or refresh the item index for O(1) lookups
 */
function ensureItemIndex(): void {
  if (itemIndex !== null && indexCacheVersion === cacheVersion) {
    return; // Index is up-to-date
  }

  // Build new index from all items
  itemIndex = new Map<string, DownloadedItem>();
  const items = getAllDownloadedItems();

  for (const item of items) {
    if (item.item.Id) {
      itemIndex.set(item.item.Id, item);
    }
  }

  indexCacheVersion = cacheVersion;
}

/**
 * Get a downloaded item by its ID
 * PERFORMANCE: Uses O(1) index lookup instead of O(n²) iteration
 */
export function getDownloadedItemById(id: string): DownloadedItem | undefined {
  ensureItemIndex();
  return itemIndex!.get(id);
}

/** The key this episode is stored under in its season, if it is. */
function storedEpisodeKey(
  episodes: DownloadedSeason["episodes"],
  id: string | undefined,
): string | undefined {
  return Object.keys(episodes).find((key) => episodes[key].item.Id === id);
}

/**
 * Add a downloaded item to the database
 */
export function addDownloadedItem(newItem: DownloadedItem): void {
  const db = getDownloadsDatabase();
  const item = withProgressOf(downloadsUserId, newItem);
  const baseItem = item.item;

  if (baseItem.Type === "Movie" && baseItem.Id) {
    db.movies[baseItem.Id] = item;
  } else if (
    baseItem.Type === "Episode" &&
    baseItem.SeriesId &&
    baseItem.ParentIndexNumber !== undefined &&
    baseItem.ParentIndexNumber !== null &&
    baseItem.IndexNumber !== undefined &&
    baseItem.IndexNumber !== null
  ) {
    // Ensure series exists
    if (!db.series[baseItem.SeriesId]) {
      const seriesInfo: Partial<BaseItemDto> = {
        Id: baseItem.SeriesId,
        Name: baseItem.SeriesName,
        Type: "Series",
      };
      db.series[baseItem.SeriesId] = {
        seriesInfo: seriesInfo as BaseItemDto,
        seasons: {},
      };
    }

    // Ensure season exists
    const seasonNumber = baseItem.ParentIndexNumber;
    if (!db.series[baseItem.SeriesId].seasons[seasonNumber]) {
      db.series[baseItem.SeriesId].seasons[seasonNumber] = {
        episodes: {},
      };
    }

    // Add episode: under its number, or under its own ID when another episode
    // already has that number, so neither pushes the other out of the list
    const { episodes } = db.series[baseItem.SeriesId].seasons[seasonNumber];
    const episodeNumber = String(baseItem.IndexNumber);
    const key =
      storedEpisodeKey(episodes, baseItem.Id) ??
      (episodes[episodeNumber] && baseItem.Id ? baseItem.Id : episodeNumber);
    episodes[key] = item;
  } else if (baseItem.Id) {
    if (!db.other) db.other = {};
    db.other[baseItem.Id] = item;
  }

  saveDownloadsDatabase(db);
}

/**
 * Remove a downloaded item from the database
 * Returns the removed item if found, undefined otherwise
 */
export function removeDownloadedItem(id: string): DownloadedItem | undefined {
  const db = getDownloadsDatabase();
  let itemToDelete: DownloadedItem | undefined;

  // Check movies
  if (db.movies[id]) {
    itemToDelete = db.movies[id];
    delete db.movies[id];
  } else {
    // Check series episodes
    for (const seriesId in db.series) {
      const series = db.series[seriesId];
      for (const seasonNum in series.seasons) {
        const season = series.seasons[seasonNum];
        for (const episodeNum in season.episodes) {
          const episode = season.episodes[episodeNum];
          if (episode.item.Id === id) {
            itemToDelete = episode;
            delete season.episodes[episodeNum];

            // Clean up empty season
            if (Object.keys(season.episodes).length === 0) {
              delete series.seasons[seasonNum];
            }

            // Clean up empty series
            if (Object.keys(series.seasons).length === 0) {
              delete db.series[seriesId];
            }

            break;
          }
        }
      }
    }

    // Check other items
    if (!itemToDelete && db.other?.[id]) {
      itemToDelete = db.other[id];
      delete db.other[id];
    }
  }

  if (itemToDelete) {
    saveDownloadsDatabase(db);
  }

  return itemToDelete;
}

/**
 * Update a downloaded item in the database. Never adds one: an item deleted in
 * the meantime stays deleted.
 */
export function updateDownloadedItem(
  _id: string,
  changedItem: DownloadedItem,
): void {
  const db = getDownloadsDatabase();
  const updatedItem = withProgressOf(downloadsUserId, changedItem);
  const baseItem = updatedItem.item;

  if (baseItem.Type === "Movie" && baseItem.Id) {
    if (db.movies[baseItem.Id]) db.movies[baseItem.Id] = updatedItem;
  } else if (
    baseItem.Type === "Episode" &&
    baseItem.SeriesId &&
    baseItem.ParentIndexNumber !== undefined &&
    baseItem.ParentIndexNumber !== null &&
    baseItem.IndexNumber !== undefined &&
    baseItem.IndexNumber !== null
  ) {
    const episodes =
      db.series[baseItem.SeriesId]?.seasons[baseItem.ParentIndexNumber]
        ?.episodes;
    const key = episodes && storedEpisodeKey(episodes, baseItem.Id);
    if (key !== undefined) episodes[key] = updatedItem;
  } else if (baseItem.Id && db.other?.[baseItem.Id]) {
    db.other[baseItem.Id] = updatedItem;
  }

  saveDownloadsDatabase(db);
}

/**
 * Clear all downloaded items from the database
 */
export function clearAllDownloadedItems(): void {
  saveDownloadsDatabase({ movies: {}, series: {}, other: {} });
  // saveDownloadsDatabase already invalidates caches
}
