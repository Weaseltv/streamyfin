import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { Freshness } from "@/constants/queryFreshness";
import type { RTRating } from "@/utils/jellyseerr/server/api/rating/rottentomatoes";
import type { MediaType } from "@/utils/jellyseerr/server/constants/media";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";

/** Matches `components/Ratings.tsx` (`RATINGS_STALE_MS`). */
export const JELLYSEERR_RATINGS_STALE_MS = 30 * 60 * 1000;

export type JellyseerrDetailMediaType = MediaType | "movie" | "tv";

export interface JellyseerrDetailClient {
  movieDetails(
    id: number,
    signal?: AbortSignal,
  ): Promise<MovieDetails | undefined>;
  tvDetails(id: number, signal?: AbortSignal): Promise<TvDetails | undefined>;
  movieRatings(id: number, signal?: AbortSignal): Promise<RTRating | undefined>;
  tvRatings(id: number, signal?: AbortSignal): Promise<RTRating | undefined>;
}

export interface PrefetchJellyseerrDetailOptions {
  /** Also prefetch Rotten Tomatoes ratings (tap-time only, never idle warm). */
  includeRatings?: boolean;
  /** Override platform TV check (defaults to `false`). */
  isTV?: boolean;
  /** Override online state (defaults to `onlineManager.isOnline()`). */
  isOnline?: boolean;
}

export interface JellyseerrWarmTarget {
  mediaType: "movie" | "tv";
  id: number;
}

/**
 * Canonical detail query key shared by `jellyseerr/page.tsx`,
 * `RequestStatusCoordinator`, `RequestsTabPage`, `JellyseerrItemRouter`,
 * and `JellyseerrIndexPage`.
 */
export function jellyseerrDetailQueryKey(
  mediaType: JellyseerrDetailMediaType,
  id: number,
) {
  return ["jellyseerr", "detail", mediaType, id] as const;
}

/**
 * Canonical ratings query key matching `JellyserrRatings` in
 * `components/Ratings.tsx`.
 */
export function jellyseerrRatingsQueryKey(
  mediaType: JellyseerrDetailMediaType,
  id: number,
) {
  return ["jellyseerr", id, mediaType, "ratings"] as const;
}

function isFetchingOrFresh(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  staleTime: number,
): boolean {
  const state = queryClient.getQueryState(queryKey);
  if (!state) return false;
  if (state.fetchStatus === "fetching") return true;
  return (
    state.status === "success" &&
    !state.isInvalidated &&
    Date.now() - state.dataUpdatedAt < staleTime
  );
}

/**
 * Prefetch a Jellyseerr/Seerr movie or TV title's detail (and optionally
 * ratings at tap time) into the exact React Query keys read by
 * `jellyseerr/page.tsx` and `components/Ratings.tsx`.
 *
 * Pure helper (no `react-native` or `mmkv` imports) so Bun unit tests can
 * verify cache-key alignment and guards directly.
 */
export async function prefetchJellyseerrDetail(
  queryClient: QueryClient,
  api: JellyseerrDetailClient | null | undefined,
  mediaType: JellyseerrDetailMediaType,
  id: number,
  options?: PrefetchJellyseerrDetailOptions,
): Promise<void> {
  if (
    options?.isTV ||
    !(options?.isOnline ?? onlineManager.isOnline()) ||
    !api ||
    (mediaType !== "movie" && mediaType !== "tv") ||
    !Number.isFinite(id) ||
    id <= 0
  ) {
    return;
  }

  const tasks: Promise<void>[] = [];
  const detailKey = jellyseerrDetailQueryKey(mediaType, id);

  if (!isFetchingOrFresh(queryClient, detailKey, Freshness.default)) {
    tasks.push(
      queryClient.prefetchQuery<MovieDetails | TvDetails | undefined>({
        queryKey: detailKey,
        queryFn: (ctx) =>
          mediaType === "movie"
            ? api.movieDetails(id, ctx.signal)
            : api.tvDetails(id, ctx.signal),
        staleTime: Freshness.default,
      }),
    );
  }

  if (options?.includeRatings === true) {
    const ratingsKey = jellyseerrRatingsQueryKey(mediaType, id);
    if (
      !isFetchingOrFresh(queryClient, ratingsKey, JELLYSEERR_RATINGS_STALE_MS)
    ) {
      tasks.push(
        queryClient.prefetchQuery({
          queryKey: ratingsKey,
          queryFn: (ctx) =>
            mediaType === "movie"
              ? api.movieRatings(id, ctx.signal)
              : api.tvRatings(id, ctx.signal),
          staleTime: JELLYSEERR_RATINGS_STALE_MS,
          retry: false,
        }),
      );
    }
  }

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

/**
 * Build a bounded priority list (default 4) interleaved across visible movie
 * and TV search rails (`movie[0], tv[0], movie[1], tv[1]`), backfilling from
 * whichever rail has more items and deduping by `${mediaType}:${id}`.
 */
export function pickJellyseerrWarmTargets(
  movies: ReadonlyArray<{ id?: number | string | null }>,
  tv: ReadonlyArray<{ id?: number | string | null }>,
  limit = 4,
): JellyseerrWarmTarget[] {
  if (limit <= 0) return [];
  const targets: JellyseerrWarmTarget[] = [];
  const seen = new Set<string>();
  let mIdx = 0;
  let tIdx = 0;

  const takeNext = (
    list: ReadonlyArray<{ id?: number | string | null }>,
    startIdx: number,
    mediaType: "movie" | "tv",
  ): number => {
    let idx = startIdx;
    while (idx < list.length) {
      const rawId = list[idx++]?.id;
      const id = typeof rawId === "number" ? rawId : Number(rawId);
      if (!Number.isFinite(id) || id <= 0) continue;
      const key = `${mediaType}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ mediaType, id });
      return idx;
    }
    return idx;
  };

  while (targets.length < limit && (mIdx < movies.length || tIdx < tv.length)) {
    if (mIdx < movies.length && targets.length < limit) {
      mIdx = takeNext(movies, mIdx, "movie");
    }
    if (tIdx < tv.length && targets.length < limit) {
      tIdx = takeNext(tv, tIdx, "tv");
    }
  }

  return targets;
}
