import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
  ItemFields,
  UserDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi, getTvShowsApi } from "@jellyfin/sdk/lib/utils/api";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { Freshness } from "@/constants/queryFreshness";
import { startupSessionKey } from "@/utils/atoms/startupReady";
import { getUserItemData } from "@/utils/jellyfin/user-library/getUserItemData";
import { loadJustAdded, loadJustReleased } from "@/utils/libraryRecommended";
import {
  DETAIL_ITEM_FIELDS,
  fetchItemDetail,
  itemDetailQueryKey,
} from "@/utils/query/reusableItemMetadata";
import {
  fetchSeasonEpisodes,
  seasonEpisodesQueryKey,
  seasonNumberEpisodesQueryKey,
} from "@/utils/query/seasonEpisodes";
import {
  STREAMING_COLLECTION_TAG,
  streamingCollectionPage0QueryOptions,
} from "@/utils/streamingCollections";

const KID_TITLE_FIELDS: ItemFields[] = ["Overview"];

/** Slim series metadata fields required by the mobile Series page. */
export const SERIES_DETAIL_FIELDS: ItemFields[] = [
  "Overview",
  "Genres",
  "RemoteTrailers",
  "ChildCount",
  "RecursiveItemCount",
  "ParentId",
  "PrimaryImageAspectRatio",
  "ProviderIds",
  "ExternalUrls",
  "Taglines",
  "Studios",
  "CanDownload",
  "PlayAccess",
  "LocalTrailerCount" as ItemFields,
];

/** Fetch a show's full detail record (slim on phones, full DTO on TV). */
export async function fetchSeriesDetail(
  api: Api,
  userId: string,
  seriesId: string,
  signal?: AbortSignal,
  isTV = false,
): Promise<BaseItemDto | null> {
  if (isTV) {
    return await getUserItemData({ api, userId, itemId: seriesId, signal });
  }
  const response = await getItemsApi(api).getItems(
    {
      userId,
      ids: [seriesId],
      fields: SERIES_DETAIL_FIELDS,
      enableImageTypes: ["Primary", "Backdrop"],
      imageTypeLimit: 1,
      enableTotalRecordCount: false,
    },
    { signal },
  );
  return response.data.Items?.[0] ?? null;
}

/** Fetch a show's season list (image-free on phones; keeps Overview + ItemCounts). */
export async function fetchSeriesSeasons(
  api: Api,
  userId: string,
  seriesId: string,
  signal?: AbortSignal,
  isTV = false,
): Promise<BaseItemDto[]> {
  const response = await api.axiosInstance.get(
    `${api.basePath}/Shows/${seriesId}/Seasons`,
    {
      params: {
        userId,
        itemId: seriesId,
        Fields: isTV
          ? "ItemCounts,PrimaryImageAspectRatio,CanDelete,MediaSourceCount,Overview"
          : "ItemCounts,Overview",
        ...(isTV ? {} : { enableImages: false }),
      },
      headers: {
        Authorization: `MediaBrowser DeviceId="${api.deviceInfo.id}", Token="${api.accessToken}"`,
      },
      signal,
    },
  );
  return (response.data.Items as BaseItemDto[] | undefined) ?? [];
}

/** Fetch Next Up for a single series (limit 1, slimmed on phones). */
export async function fetchNextUpForSeries(
  api: Api,
  userId: string,
  seriesId: string,
  signal?: AbortSignal,
  isTV = false,
): Promise<BaseItemDto[]> {
  const response = await getTvShowsApi(api).getNextUp(
    {
      userId,
      seriesId,
      fields: ["MediaSourceCount"],
      limit: 1,
      ...(isTV
        ? {}
        : {
            imageTypeLimit: 1,
            enableImageTypes: ["Primary", "Thumb", "Backdrop"],
            enableTotalRecordCount: false,
          }),
    },
    { signal },
  );
  return response.data.Items ?? [];
}

/** Fetch one page of an actor/person's filmography (Movies + Series). */
export async function fetchPersonFilmographyPage(
  api: Api,
  userId: string,
  personId: string,
  pageParam: number,
  signal?: AbortSignal,
): Promise<BaseItemDtoQueryResult | null> {
  const response = await getItemsApi(api).getItems(
    {
      userId,
      personIds: [personId],
      startIndex: pageParam,
      limit: 16,
      sortOrder: ["Descending", "Descending", "Ascending"],
      includeItemTypes: ["Movie", "Series"],
      recursive: true,
      fields: ["ParentId", "PrimaryImageAspectRatio"],
      sortBy: ["PremiereDate", "ProductionYear", "SortName"],
      collapseBoxSetItems: false,
      imageTypeLimit: 1,
      enableImageTypes: ["Primary", "Backdrop"],
    },
    { signal },
  );
  return response.data;
}

export interface PrefetchItemRouteOptions {
  isOffline?: boolean;
  isTV?: boolean;
  /** Remembered season index for a series (from `seasonIndexAtom`). */
  rememberedSeasonIndex?: number;
}

/**
 * Kick off destination React Query prefetches at tap time (BEFORE `router.push`)
 * so HTTP RTT overlaps iOS's native push transition instead of waiting for screen mount.
 *
 * Kid safety: when `isPhoneKid(user)` is true, prefetches ONLY kid-scoped queries
 * with `gcTime: 0` through the kid-guarded `api` (never adult keys or Jellyseerr).
 */
export function prefetchItemRoute(
  queryClient: QueryClient,
  api: Api | null | undefined,
  user: UserDto | null | undefined,
  item: BaseItemDto,
  options: PrefetchItemRouteOptions = {},
): void {
  const isOffline = options.isOffline ?? false;
  const isTV = options.isTV ?? false;
  if (isOffline || isTV || !api || !user?.Id || !item?.Id) return;
  if (!onlineManager.isOnline()) return;

  const userId = user.Id;

  // Kid profile branch: strictly kid-scoped keys with gcTime: 0
  if (user.Policy?.MaxParentalRating != null) {
    const scope = startupSessionKey(api.basePath, userId);
    if (!scope) return;

    if (item.Type === "Series" || (item.Type === "Season" && item.SeriesId)) {
      const seriesId = item.Type === "Season" ? item.SeriesId! : item.Id;
      void queryClient.prefetchQuery({
        queryKey: itemDetailQueryKey(seriesId, KID_TITLE_FIELDS, scope),
        queryFn: ({ signal }) =>
          fetchItemDetail(
            api,
            userId,
            seriesId,
            signal,
            KID_TITLE_FIELDS,
            false,
          ),
        staleTime: Freshness.detail,
        gcTime: 0,
      });
      void queryClient.prefetchQuery({
        queryKey: ["seasons", seriesId, "kid", scope],
        queryFn: ({ signal }) =>
          getTvShowsApi(api)
            .getSeasons(
              { userId, seriesId, fields: ["Overview", "ItemCounts"] },
              { signal },
            )
            .then((r) => r.data.Items ?? []),
        staleTime: Freshness.detail,
        gcTime: 0,
      });
      if (item.Type === "Season" && item.Id) {
        void queryClient.prefetchQuery({
          queryKey: ["kid-episodes", seriesId, item.Id, scope],
          queryFn: ({ signal }) =>
            getTvShowsApi(api)
              .getEpisodes(
                {
                  userId,
                  seriesId,
                  seasonId: item.Id,
                  fields: ["Overview"],
                  imageTypeLimit: 1,
                  enableImageTypes: ["Primary"],
                },
                { signal },
              )
              .then((r) => r.data.Items ?? []),
          staleTime: Freshness.detail,
          gcTime: 0,
        });
      }
      return;
    }

    if (item.Type === "Movie" || item.Type === "Episode") {
      void queryClient.prefetchQuery({
        queryKey: itemDetailQueryKey(item.Id, KID_TITLE_FIELDS, scope),
        queryFn: ({ signal }) =>
          fetchItemDetail(
            api,
            userId,
            item.Id!,
            signal,
            KID_TITLE_FIELDS,
            false,
          ),
        staleTime: Freshness.detail,
        gcTime: 0,
      });
    }
    return;
  }

  // Adult mobile branch
  if (item.Type === "Series") {
    const seriesId = item.Id;
    const targetSeason =
      options.rememberedSeasonIndex !== undefined &&
      !Number.isNaN(options.rememberedSeasonIndex)
        ? options.rememberedSeasonIndex
        : 1;

    void queryClient.prefetchQuery({
      queryKey: ["series", seriesId, false, 0],
      queryFn: ({ signal }) =>
        fetchSeriesDetail(api, userId, seriesId, signal, false),
      staleTime: Freshness.detail,
    });
    void queryClient.prefetchQuery({
      queryKey: ["seasons", seriesId, false, 0],
      queryFn: ({ signal }) =>
        fetchSeriesSeasons(api, userId, seriesId, signal, false),
      staleTime: Freshness.detail,
    });
    void queryClient.prefetchQuery({
      queryKey: ["nextUp", seriesId],
      queryFn: ({ signal }) =>
        fetchNextUpForSeries(api, userId, seriesId, signal, false),
      staleTime: Freshness.default,
    });
    // Collapse the 2-RTT seasons -> episodes waterfall into RTT 1 and seed the
    // canonical seasonId cache key immediately so SeasonPicker never fires a 2nd RTT.
    void queryClient.prefetchQuery({
      queryKey: seasonNumberEpisodesQueryKey(seriesId, targetSeason),
      queryFn: async ({ signal }) => {
        const items = await fetchSeasonEpisodes({
          api,
          userId,
          seriesId,
          season: targetSeason,
          signal,
          isTV: false,
        });
        const resolvedSeasonId = items[0]?.SeasonId;
        if (resolvedSeasonId) {
          queryClient.setQueryData(
            seasonEpisodesQueryKey(seriesId, resolvedSeasonId),
            items,
          );
        }
        return items;
      },
      staleTime: Freshness.detail,
    });
    return;
  }

  if (item.Type === "Season" && item.SeriesId) {
    const seriesId = item.SeriesId;
    const seasonId = item.Id;

    void queryClient.prefetchQuery({
      queryKey: ["series", seriesId, false, 0],
      queryFn: ({ signal }) =>
        fetchSeriesDetail(api, userId, seriesId, signal, false),
      staleTime: Freshness.detail,
    });
    void queryClient.prefetchQuery({
      queryKey: ["seasons", seriesId, false, 0],
      queryFn: ({ signal }) =>
        fetchSeriesSeasons(api, userId, seriesId, signal, false),
      staleTime: Freshness.detail,
    });
    void queryClient.prefetchQuery({
      queryKey: seasonEpisodesQueryKey(seriesId, seasonId),
      queryFn: ({ signal }) =>
        fetchSeasonEpisodes({
          api,
          userId,
          seriesId,
          seasonId,
          signal,
          isTV: false,
        }),
      staleTime: Freshness.detail,
    });
    void queryClient.prefetchQuery({
      queryKey: ["nextUp", seriesId],
      queryFn: ({ signal }) =>
        fetchNextUpForSeries(api, userId, seriesId, signal, false),
      staleTime: Freshness.default,
    });
    return;
  }

  if (item.Type === "Person") {
    const personId = item.Id;
    void queryClient.prefetchQuery({
      queryKey: ["item", personId, api.basePath, userId],
      queryFn: ({ signal }) =>
        getUserItemData({ api, userId, itemId: personId, signal }),
      staleTime: Freshness.person,
    });
    void queryClient.prefetchInfiniteQuery({
      queryKey: ["actor", "movies", personId, api.basePath, userId],
      queryFn: ({ pageParam, signal }) =>
        fetchPersonFilmographyPage(api, userId, personId, pageParam, signal),
      initialPageParam: 0,
      staleTime: Freshness.person,
    });
    return;
  }

  if (item.Type === "BoxSet" && Array.isArray(item.Tags)) {
    if (item.Tags.includes(STREAMING_COLLECTION_TAG)) {
      void queryClient.prefetchInfiniteQuery(
        streamingCollectionPage0QueryOptions(api, userId, item.Id),
      );
    }
    return;
  }

  if (item.Type === "CollectionFolder") {
    if (item.CollectionType === "movies" || item.CollectionType === "tvshows") {
      const target = {
        id: item.Id,
        movies: item.CollectionType === "movies",
      };
      void queryClient.prefetchQuery({
        queryKey: ["library-recommended", item.Id, userId, "released"],
        queryFn: ({ signal }) => loadJustReleased(api, userId, target, signal),
        staleTime: Freshness.catalog,
      });
      void queryClient.prefetchQuery({
        queryKey: ["library-recommended", item.Id, userId, "added"],
        queryFn: ({ signal }) => loadJustAdded(api, userId, target, signal),
        staleTime: Freshness.catalog,
      });
    }
    return;
  }

  if (
    item.Type === "Movie" ||
    item.Type === "Episode" ||
    item.Type === "Video" ||
    item.Type === "MusicVideo"
  ) {
    void queryClient.prefetchQuery({
      queryKey: itemDetailQueryKey(item.Id, DETAIL_ITEM_FIELDS),
      queryFn: ({ signal }) =>
        fetchItemDetail(
          api,
          userId,
          item.Id!,
          signal,
          DETAIL_ITEM_FIELDS,
          false,
        ),
      staleTime: Freshness.detail,
    });
    if (item.Type === "Episode" && item.SeriesId && item.SeasonId) {
      void queryClient.prefetchQuery({
        queryKey: seasonEpisodesQueryKey(item.SeriesId, item.SeasonId),
        queryFn: ({ signal }) =>
          fetchSeasonEpisodes({
            api,
            userId,
            seriesId: item.SeriesId!,
            seasonId: item.SeasonId!,
            signal,
            isTV: false,
          }),
        staleTime: Freshness.detail,
      });
    }
  }
}
