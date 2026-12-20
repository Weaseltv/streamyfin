import { afterEach, describe, expect, test } from "bun:test";
import { hashKey, onlineManager, QueryClient } from "@tanstack/react-query";
import { Freshness } from "@/constants/queryFreshness";
import type { RTRating } from "@/utils/jellyseerr/server/api/rating/rottentomatoes";
import { MediaType } from "@/utils/jellyseerr/server/constants/media";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import {
  JELLYSEERR_RATINGS_STALE_MS,
  type JellyseerrDetailClient,
  jellyseerrDetailQueryKey,
  jellyseerrRatingsQueryKey,
  pickJellyseerrWarmTargets,
  prefetchJellyseerrDetail,
} from "./jellyseerrDetail";

afterEach(() => {
  onlineManager.setOnline(true);
});

function createMockApi(overrides?: Partial<JellyseerrDetailClient>) {
  const calls: Array<{
    method: keyof JellyseerrDetailClient;
    id: number;
    hasSignal: boolean;
  }> = [];

  const api: JellyseerrDetailClient = {
    movieDetails: async (id, signal) => {
      calls.push({ method: "movieDetails", id, hasSignal: Boolean(signal) });
      return { id, title: `Movie ${id}` } as MovieDetails;
    },
    tvDetails: async (id, signal) => {
      calls.push({ method: "tvDetails", id, hasSignal: Boolean(signal) });
      return { id, name: `Show ${id}` } as TvDetails;
    },
    movieRatings: async (id, signal) => {
      calls.push({ method: "movieRatings", id, hasSignal: Boolean(signal) });
      return {
        title: `Movie ${id}`,
        year: 2024,
        url: "https://example.com",
        criticsRating: "Fresh",
        criticsScore: 90,
        audienceRating: "Upright",
        audienceScore: 88,
      } as RTRating;
    },
    tvRatings: async (id, signal) => {
      calls.push({ method: "tvRatings", id, hasSignal: Boolean(signal) });
      return {
        title: `Show ${id}`,
        year: 2024,
        url: "https://example.com",
        criticsRating: "Fresh",
        criticsScore: 92,
        audienceRating: "Upright",
        audienceScore: 85,
      } as RTRating;
    },
    ...overrides,
  };

  return { api, calls };
}

function createClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
    },
  });
}

describe("jellyseerrDetail query keys", () => {
  test("detail keys match jellyseerr/page.tsx for movie and tv", () => {
    expect(jellyseerrDetailQueryKey("movie", 550)).toEqual([
      "jellyseerr",
      "detail",
      "movie",
      550,
    ]);
    expect(jellyseerrDetailQueryKey("tv", 1396)).toEqual([
      "jellyseerr",
      "detail",
      "tv",
      1396,
    ]);
    expect(hashKey(jellyseerrDetailQueryKey(MediaType.MOVIE, 550))).toBe(
      hashKey(["jellyseerr", "detail", "movie", 550]),
    );
    expect(hashKey(jellyseerrDetailQueryKey(MediaType.TV, 1396))).toBe(
      hashKey(["jellyseerr", "detail", "tv", 1396]),
    );
  });

  test("ratings keys match components/Ratings.tsx for movie and tv", () => {
    expect(jellyseerrRatingsQueryKey("movie", 550)).toEqual([
      "jellyseerr",
      550,
      "movie",
      "ratings",
    ]);
    expect(jellyseerrRatingsQueryKey("tv", 1396)).toEqual([
      "jellyseerr",
      1396,
      "tv",
      "ratings",
    ]);
    expect(hashKey(jellyseerrRatingsQueryKey(MediaType.MOVIE, 550))).toBe(
      hashKey(["jellyseerr", 550, "movie", "ratings"]),
    );
    expect(hashKey(jellyseerrRatingsQueryKey(MediaType.TV, 1396))).toBe(
      hashKey(["jellyseerr", 1396, "tv", "ratings"]),
    );
  });
});

describe("prefetchJellyseerrDetail", () => {
  test("prefetches movie and tv details into canonical cache keys without ratings by default", async () => {
    const client = createClient();
    const { api, calls } = createMockApi();

    await prefetchJellyseerrDetail(client, api, "movie", 550);
    await prefetchJellyseerrDetail(client, api, "tv", 1396);

    expect(calls).toEqual([
      { method: "movieDetails", id: 550, hasSignal: true },
      { method: "tvDetails", id: 1396, hasSignal: true },
    ]);
    expect(client.getQueryData(jellyseerrDetailQueryKey("movie", 550))).toEqual(
      { id: 550, title: "Movie 550" },
    );
    expect(client.getQueryData(jellyseerrDetailQueryKey("tv", 1396))).toEqual({
      id: 1396,
      name: "Show 1396",
    });
    expect(
      client.getQueryState(jellyseerrRatingsQueryKey("movie", 550)),
    ).toBeUndefined();
    expect(
      client.getQueryState(jellyseerrRatingsQueryKey("tv", 1396)),
    ).toBeUndefined();
  });

  test("is a no-op on TV, offline, missing api, or invalid IDs", async () => {
    const client = createClient();
    const { api, calls } = createMockApi();

    // TV
    await prefetchJellyseerrDetail(client, api, "movie", 10, { isTV: true });
    // Explicit offline option
    await prefetchJellyseerrDetail(client, api, "movie", 11, {
      isOnline: false,
    });
    // Default onlineManager offline
    onlineManager.setOnline(false);
    await prefetchJellyseerrDetail(client, api, "movie", 12);
    onlineManager.setOnline(true);
    // Missing api
    await prefetchJellyseerrDetail(client, null, "movie", 13);
    await prefetchJellyseerrDetail(client, undefined, "tv", 14);
    // Invalid IDs
    await prefetchJellyseerrDetail(client, api, "movie", 0);
    await prefetchJellyseerrDetail(client, api, "movie", -5);
    await prefetchJellyseerrDetail(client, api, "tv", Number.NaN);
    await prefetchJellyseerrDetail(client, api, "tv", Number.POSITIVE_INFINITY);

    expect(calls).toEqual([]);
  });

  test("skips when detail query is already fresh, and refetches when stale or invalidated", async () => {
    const client = createClient();
    const { api, calls } = createMockApi();
    const key = jellyseerrDetailQueryKey("movie", 42);

    // Fresh cache entry -> skipped
    client.setQueryData(
      key,
      { id: 42, title: "Cached" },
      {
        updatedAt: Date.now() - 1000,
      },
    );
    await prefetchJellyseerrDetail(client, api, "movie", 42);
    expect(calls).toEqual([]);

    // Stale cache entry -> refetched
    client.setQueryData(
      key,
      { id: 42, title: "Stale" },
      {
        updatedAt: Date.now() - Freshness.default - 1000,
      },
    );
    await prefetchJellyseerrDetail(client, api, "movie", 42);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("movieDetails");

    // Fresh but invalidated -> refetched
    await client.invalidateQueries({ queryKey: key, refetchType: "none" });
    await prefetchJellyseerrDetail(client, api, "movie", 42);
    expect(calls).toHaveLength(2);
  });

  test("skips when a detail fetch is already in flight", async () => {
    const client = createClient();
    let resolveFetch: ((value: MovieDetails) => void) | null = null;
    const { api, calls } = createMockApi({
      movieDetails: async (id, signal) => {
        calls.push({ method: "movieDetails", id, hasSignal: Boolean(signal) });
        return await new Promise<MovieDetails>((resolve) => {
          resolveFetch = resolve;
        });
      },
    });

    const first = prefetchJellyseerrDetail(client, api, "movie", 77);
    const second = prefetchJellyseerrDetail(client, api, "movie", 77);
    await second;
    expect(calls).toHaveLength(1);

    resolveFetch?.({ id: 77, title: "Resolved" } as MovieDetails);
    await first;
    expect(calls).toHaveLength(1);
    expect(client.getQueryData(jellyseerrDetailQueryKey("movie", 77))).toEqual({
      id: 77,
      title: "Resolved",
    });
  });

  test("prefetches ratings only when includeRatings is true, matching movie/tv endpoints and retry: false", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: 2, retryDelay: 1, gcTime: Number.POSITIVE_INFINITY },
      },
    });
    const { api, calls } = createMockApi({
      tvRatings: async (id, signal) => {
        calls.push({ method: "tvRatings", id, hasSignal: Boolean(signal) });
        throw new Error("ratings unavailable");
      },
    });

    // Movie: both detail and ratings succeed
    await prefetchJellyseerrDetail(client, api, "movie", 101, {
      includeRatings: true,
    });
    expect(calls.map((c) => c.method)).toEqual([
      "movieDetails",
      "movieRatings",
    ]);
    expect(
      client.getQueryData(jellyseerrRatingsQueryKey("movie", 101)),
    ).toMatchObject({ criticsScore: 90 });

    // Already fresh detail + ratings -> second tap-time call is a full no-op
    await prefetchJellyseerrDetail(client, api, "movie", 101, {
      includeRatings: true,
    });
    expect(calls).toHaveLength(2);

    // Pre-warmed detail (fresh) + cold ratings -> only ratings fetched on tap
    client.setQueryData(
      jellyseerrDetailQueryKey("movie", 102),
      { id: 102, title: "Warm" },
      { updatedAt: Date.now() },
    );
    await prefetchJellyseerrDetail(client, api, "movie", 102, {
      includeRatings: true,
    });
    expect(calls.slice(2)).toEqual([
      { method: "movieRatings", id: 102, hasSignal: true },
    ]);

    // Stale ratings entry gets refetched when older than 30 min
    client.setQueryData(
      jellyseerrRatingsQueryKey("movie", 102),
      { criticsScore: 10 },
      { updatedAt: Date.now() - JELLYSEERR_RATINGS_STALE_MS - 1000 },
    );
    await prefetchJellyseerrDetail(client, api, "movie", 102, {
      includeRatings: true,
    });
    expect(calls.slice(3)).toEqual([
      { method: "movieRatings", id: 102, hasSignal: true },
    ]);

    // TV ratings failure does not retry (retry: false overrides QueryClient retry: 2)
    await prefetchJellyseerrDetail(client, api, "tv", 202, {
      includeRatings: true,
    });
    expect(calls.filter((c) => c.method === "tvRatings")).toHaveLength(1);
  });
});

describe("pickJellyseerrWarmTargets", () => {
  test("interleaves movies and tv rails up to 4 and backfills from longer rail", () => {
    expect(
      pickJellyseerrWarmTargets(
        [{ id: 1 }, { id: 2 }, { id: 3 }],
        [{ id: 10 }, { id: 20 }, { id: 30 }],
      ),
    ).toEqual([
      { mediaType: "movie", id: 1 },
      { mediaType: "tv", id: 10 },
      { mediaType: "movie", id: 2 },
      { mediaType: "tv", id: 20 },
    ]);

    expect(
      pickJellyseerrWarmTargets(
        [{ id: 1 }],
        [{ id: 10 }, { id: 20 }, { id: 30 }, { id: 40 }],
      ),
    ).toEqual([
      { mediaType: "movie", id: 1 },
      { mediaType: "tv", id: 10 },
      { mediaType: "tv", id: 20 },
      { mediaType: "tv", id: 30 },
    ]);

    expect(
      pickJellyseerrWarmTargets(
        [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }],
        [],
      ),
    ).toEqual([
      { mediaType: "movie", id: 1 },
      { mediaType: "movie", id: 2 },
      { mediaType: "movie", id: 3 },
      { mediaType: "movie", id: 4 },
    ]);
  });

  test("dedupes by mediaType:id and skips invalid IDs", () => {
    expect(
      pickJellyseerrWarmTargets(
        [{ id: 0 }, { id: 5 }, { id: 5 }, { id: -1 }, { id: 6 }],
        [{ id: 5 }, { id: Number.NaN }, { id: 5 }, { id: 7 }],
      ),
    ).toEqual([
      { mediaType: "movie", id: 5 },
      { mediaType: "tv", id: 5 },
      { mediaType: "movie", id: 6 },
      { mediaType: "tv", id: 7 },
    ]);
  });
});
