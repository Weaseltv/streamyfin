import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getTvShowsApi } from "@jellyfin/sdk/lib/utils/api";

/**
 * One season's episodes from the server, as the show page lists them and the
 * episode page's strip draws them. Both read this one cache entry, so an
 * episode opened from its show draws the strip without asking again.
 *
 * The shape is the show page's original one and must stay: the refresh after
 * playback finds a show's lists by `["episodes", seriesId, ...]`
 * (`utils/query/playbackRefresh.ts`), and marking played invalidates
 * `["episodes"]`. The trailing `false, 0` are the online values of the
 * show page's offline flag and downloads revision.
 */
export const seasonEpisodesQueryKey = (
  seriesId: string | null | undefined,
  seasonId: string | null | undefined,
) => ["episodes", seriesId, seasonId, false, 0] as const;

/**
 * Parallel RTT-1 cache key for fetching a target season by number before
 * `seasons` returns its `seasonId`. Shares the `["episodes", seriesId, ...]`
 * prefix so playback refresh and played-status invalidation cover it too.
 */
export const seasonNumberEpisodesQueryKey = (
  seriesId: string | null | undefined,
  seasonNumber: number | null | undefined,
) =>
  [
    "episodes",
    seriesId,
    seasonNumber != null ? `season:${seasonNumber}` : undefined,
    false,
    0,
  ] as const;

/**
 * A kid page's list of one season (kid-only fields, never the adult entry).
 * Shares the `["episodes", seriesId, ...]` prefix so playback refresh and
 * marking played cover it too.
 */
export const kidSeasonEpisodesQueryKey = (
  seriesId: string | null | undefined,
  seasonId: string | null | undefined,
  scope: string | null | undefined,
) => ["episodes", seriesId, "kid-season", seasonId, scope] as const;

/**
 * The season a list fetched by season NUMBER may be stored under, or undefined
 * when it can't be told: a show can have two seasons with one number, or mix
 * specials into a season.
 */
export function numberedSeasonId(
  items: readonly BaseItemDto[],
  seasonNumber: number,
): string | undefined {
  const seasonId = items[0]?.SeasonId;
  if (!seasonId) return undefined;
  return items.every(
    (item) =>
      item.SeasonId === seasonId && item.ParentIndexNumber === seasonNumber,
  )
    ? seasonId
    : undefined;
}

function isTvRuntime(): boolean {
  try {
    // Lazy lookup avoids hard-failing pure `bun test` runs when Platform isn't mocked.
    const rn = require("react-native") as { Platform?: { isTV?: boolean } };
    return Boolean(rn?.Platform?.isTV);
  } catch {
    return false;
  }
}

/**
 * Lightweight on purpose: rows and cards show title, runtime and progress.
 * The download sheet fetches the full episode when it is opened and playback
 * resolves its own media source, so MediaSources, MediaStreams, Overview and
 * Trickplay (3.6x the payload) stay out.
 */
export async function fetchSeasonEpisodes({
  api,
  userId,
  seriesId,
  seasonId,
  season,
  signal,
  isTV,
}: {
  api: Api;
  userId: string;
  seriesId: string;
  seasonId?: string;
  /** Optional season number for RTT-1 parallel fetch before seasonId is known. */
  season?: number;
  /** The query's own signal: cancels the request when nobody shows the list. */
  signal?: AbortSignal;
  /** Override platform check (defaults to `Platform.isTV`). */
  isTV?: boolean;
}): Promise<BaseItemDto[]> {
  const tv = isTV ?? isTvRuntime();
  const res = await getTvShowsApi(api).getEpisodes(
    {
      seriesId,
      userId,
      ...(seasonId !== undefined ? { seasonId } : {}),
      ...(seasonId === undefined && season !== undefined ? { season } : {}),
      enableUserData: true,
      ...(!tv
        ? {
            imageTypeLimit: 1,
            enableImageTypes: ["Primary"],
          }
        : {}),
    },
    { signal },
  );

  if (res.data.TotalRecordCount === 0)
    console.warn(
      "No episodes found for season ~",
      seasonId ?? (season !== undefined ? `season:${season}` : "unknown"),
    );

  return res.data.Items ?? [];
}
