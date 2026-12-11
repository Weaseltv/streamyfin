import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";

/**
 * Show, season and episode cards, shared by the iPhone and Android phone apps
 * (one codebase) and written to the same rules as the Android TV app.
 *
 * Everywhere a season is drawn as a card (Home rows, the Watchlist, library,
 * collection and playlist grids...) it carries its show's name over
 * "Season 4", never "Season 4 / 2018" on its own, and its show's poster when
 * it has none.
 *
 * The Recently Added TV Shows row adds how many episodes just arrived. Its
 * cards come from Jellyfin's grouped "latest" list
 * (`/Users/{userId}/Items/Latest`, grouping on), one of three types:
 * - Episode: a single new episode.
 * - Season: several new episodes, all in one season of the show.
 * - Series: new episodes across more than one season, or a show that has only
 *   one season.
 */

/**
 * How far back from a card's newest episode another episode still counts as
 * part of the same new batch. Black Gold got 11 episodes on Dec 5 and 32 on
 * Dec 8 2026: its card reads "32 New", not 43.
 */
export const NEW_EPISODE_BATCH_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Episodes asked for at a time while counting. Some shows have 600+. */
export const NEW_EPISODE_PAGE_SIZE = 100;

/**
 * Query root for the counts. Not one of the roots saved for offline use: a
 * count is kept only while Home is open. Pulling Home to refresh, or the
 * server reporting new media, asks again.
 */
export const NEW_EPISODE_COUNT_ROOT = "recentlyAddedNewCount";

/** The cards that carry a count of new episodes. */
export function hasNewEpisodeCount(item: Pick<BaseItemDto, "Type">) {
  return item.Type === "Season" || item.Type === "Series";
}

/** One page of a card's episodes, newest first. */
export type EpisodeDatesPage = (string | null | undefined)[];

/**
 * How many episodes arrived in the card's latest batch: the newest episode
 * and every episode created no more than {@link NEW_EPISODE_BATCH_WINDOW_MS}
 * before it.
 *
 * Jellyfin sends no such number, and its date filters can't give it:
 * MinDateCreated is ignored, and MinDateLastSaved moves on every metadata
 * refresh. So the card's episodes are read newest first, a page at a time,
 * and the count stops at the first episode older than the cutoff.
 *
 * @param fetchPage the DateCreated of each episode from `startIndex`, newest
 *   first, at most `limit` of them.
 */
export async function countNewEpisodes(
  fetchPage: (startIndex: number, limit: number) => Promise<EpisodeDatesPage>,
): Promise<number> {
  let cutoff: number | null = null;
  let count = 0;
  for (let startIndex = 0; ; startIndex += NEW_EPISODE_PAGE_SIZE) {
    const page = await fetchPage(startIndex, NEW_EPISODE_PAGE_SIZE);
    for (const date of page) {
      const created = date ? Date.parse(date) : Number.NaN;
      // Sorted newest first, so an episode without a date is past the batch
      if (Number.isNaN(created)) return count;
      if (cutoff === null) cutoff = created - NEW_EPISODE_BATCH_WINDOW_MS;
      if (created < cutoff) return count;
      count++;
    }
    if (page.length < NEW_EPISODE_PAGE_SIZE) return count;
  }
}

/** A card's title: the show's name on season and episode cards, never "Season 4". */
export function showCardTitle(
  item: Pick<BaseItemDto, "Type" | "Name" | "SeriesName">,
): string {
  if (item.Type === "Season" || item.Type === "Episode") {
    return item.SeriesName || item.Name || "";
  }
  return item.Name || "";
}

/**
 * A season's line on a card, as on the Android TV: "Season 4", or the
 * season's own name ("Specials") when it has no number above 0.
 *
 * @param seasonNumberLabel turns a number into its words ("Season 4").
 */
export function seasonCardLabel(
  item: Pick<BaseItemDto, "IndexNumber" | "Name">,
  seasonNumberLabel: (seasonNumber: number) => string,
): string {
  return item.IndexNumber != null && item.IndexNumber > 0
    ? seasonNumberLabel(item.IndexNumber)
    : (item.Name ?? "");
}

/** A season card anywhere: "Mia and Me" over "Season 4". */
export function seasonCardCaption(
  item: Pick<BaseItemDto, "Type" | "Name" | "SeriesName" | "IndexNumber">,
  seasonNumberLabel: (seasonNumber: number) => string,
): { title: string; detail: string } {
  return {
    title: showCardTitle(item),
    detail: seasonCardLabel(item, seasonNumberLabel),
  };
}

/**
 * The line under a Recently Added Season or Series card's title:
 * - Season: "Season 4 · 26 New", or "Season 4" alone while the count loads
 *   or if it failed.
 * - Series: "79 New", or nothing while the count loads or if it failed.
 *
 * Never an unwatched total or a year. Episode cards keep their
 * "S3:E10 · One Week" line and don't come here.
 *
 * @param labels turn a count into its words ("26 New") and a season number
 * into its ("Season 4").
 */
export function recentlyAddedCardDetail(
  item: Pick<BaseItemDto, "Type" | "IndexNumber" | "Name">,
  newCount: number | null | undefined,
  labels: {
    newEpisodes: (count: number) => string;
    seasonNumber: (seasonNumber: number) => string;
  },
): string {
  const count =
    newCount != null && newCount > 0 ? labels.newEpisodes(newCount) : null;
  if (item.Type === "Season") {
    return [seasonCardLabel(item, labels.seasonNumber), count]
      .filter(Boolean)
      .join(" · ");
  }
  if (item.Type === "Series") return count ?? "";
  return "";
}

/** A season's page or banner title: "Mia and Me · Season 4". */
export function seasonHeaderTitle(
  seriesName: string | null | undefined,
  seasonName: string | null | undefined,
): string {
  return [seriesName, seasonName].filter(Boolean).join(" · ");
}

/**
 * The top of a show's page opened at a season, from any season card, in the
 * main app and the kids profile alike: "Mia and Me · Season 4" over the
 * season's description, else the show's.
 */
export function seasonPageHeader(
  show: Pick<BaseItemDto, "Name" | "Overview">,
  season: Pick<BaseItemDto, "Name" | "Overview">,
): { title: string; overview: string | undefined } {
  return {
    title: seasonHeaderTitle(show.Name, season.Name),
    overview: firstOverview(season.Overview, show.Overview),
  };
}

/**
 * The first description that isn't empty:
 * - Season: the season's, then the show's.
 * - Episode: the episode's, then the show's.
 * - Series: the show's.
 *
 * Over half of the server's seasons have none, so the show's matters.
 */
export function firstOverview(
  ...overviews: (string | null | undefined)[]
): string | undefined {
  return overviews.find((text) => !!text?.trim()) ?? undefined;
}

/**
 * The show's poster when a poster card draws that instead of the item's own,
 * else null (the card draws its own poster).
 * - Episode: always the show's, as before.
 * - Season: the season's own, then the show's when the season has none.
 *   Somebody's Gotta Do It Season 4 has no poster on the server, TVDB or
 *   TMDB, and its card was blank although the show has one.
 */
export function showPosterFor(
  item: Pick<
    BaseItemDto,
    "Type" | "ImageTags" | "SeriesId" | "SeriesPrimaryImageTag"
  >,
): { seriesId: string; tag?: string } | null {
  if (!item.SeriesId) return null;
  const fromShow =
    item.Type === "Episode" ||
    (item.Type === "Season" && !item.ImageTags?.Primary);
  if (!fromShow) return null;
  return {
    seriesId: item.SeriesId,
    tag: item.SeriesPrimaryImageTag ?? undefined,
  };
}
