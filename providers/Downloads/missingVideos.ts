import type { DownloadedItem, DownloadsDatabase } from "./types";

/** The database without the entries whose video is gone, seasons and shows left empty included. */
export function withoutMissingVideos(
  stored: DownloadsDatabase,
  isMissing: (item: DownloadedItem) => boolean,
): { db: DownloadsDatabase; missing: number } {
  let missing = 0;
  const present = (items: Record<string, DownloadedItem> = {}) =>
    Object.fromEntries(
      Object.entries(items).filter(([, item]) => {
        if (!isMissing(item)) return true;
        missing++;
        return false;
      }),
    );

  const series: DownloadsDatabase["series"] = {};
  for (const [seriesId, show] of Object.entries(stored.series ?? {})) {
    const seasons: typeof show.seasons = {};
    for (const [number, season] of Object.entries(show.seasons)) {
      const episodes = present(season.episodes);
      if (Object.keys(episodes).length > 0) {
        seasons[Number(number)] = { ...season, episodes };
      }
    }
    if (Object.keys(seasons).length > 0) {
      series[seriesId] = { ...show, seasons };
    }
  }

  const db = {
    ...stored,
    movies: present(stored.movies),
    series,
    other: present(stored.other),
  };
  return missing > 0 ? { db, missing } : { db: stored, missing };
}
