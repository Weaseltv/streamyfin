import type { Api } from "@jellyfin/sdk";
import {
  type BaseItemDto,
  type BaseItemDtoQueryResult,
  type BaseItemKind,
  ImageType,
  ItemFields,
  type ItemSortBy,
  type SortOrder,
  type UserDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  getItemsApi,
  getLiveTvApi,
  getTvShowsApi,
  getUserLibraryApi,
} from "@jellyfin/sdk/lib/utils/api";
import {
  infiniteQueryOptions,
  onlineManager,
  type QueryClient,
} from "@tanstack/react-query";
import { Freshness } from "@/constants/queryFreshness";
import { startupSessionKey } from "@/utils/atoms/startupReady";
import { isKidContentFiltered } from "@/utils/jellyfin/kidContentGuard";
import { getUserItemData } from "@/utils/jellyfin/user-library/getUserItemData";
import {
  type LibraryFilterStorage,
  prefetchLibraryLanding,
} from "@/utils/query/libraryQueries";
import { liveTvChannelsQuery } from "@/utils/query/liveTv";
import {
  DETAIL_ITEM_FIELDS,
  fetchItemDetail,
  itemDetailQueryKey,
} from "@/utils/query/reusableItemMetadata";
import {
  fetchSeasonEpisodes,
  kidSeasonEpisodesQueryKey,
  numberedSeasonId,
  seasonEpisodesQueryKey,
  seasonNumberEpisodesQueryKey,
} from "@/utils/query/seasonEpisodes";
import {
  STREAMING_COLLECTION_TAG,
  streamingCollectionPage0QueryOptions,
} from "@/utils/streamingCollections";

const KID_TITLE_FIELDS: ItemFields[] = ["Overview"];
const DEFAULT_SCREEN_WIDTH = 390;
const REGULAR_COLLECTION_PAGE_SIZE = 18;
const COLLECTION_META_STALE_MS = 5 * 60 * 1000;
const LIVE_TV_CHANNELS_STALE_MS = 10 * 60 * 1000;
const REGULAR_COLLECTION_ALL_TYPES: BaseItemKind[] = [
  "Movie",
  "Series",
  "Season",
  "Episode",
  "Video",
  "BoxSet",
];

const VALID_COLLECTION_SORT_BY: ReadonlySet<string> = new Set([
  "Default",
  "SortName",
  "CommunityRating",
  "CriticRating",
  "DateCreated",
  "DatePlayed",
  "PlayCount",
  "ProductionYear",
  "PremiereDate",
  "Runtime",
  "OfficialRating",
  "Random",
]);

function resolveRegularCollectionDefaultSortBy(
  collection: Pick<BaseItemDto, "DisplayOrder">,
): ItemSortBy {
  const order = collection.DisplayOrder;
  if (order && VALID_COLLECTION_SORT_BY.has(order)) {
    return order as ItemSortBy;
  }
  return "PremiereDate";
}

/**
 * Page-0 infiniteQueryOptions for a non-streaming BoxSet collection, matching
 * `collections/[collectionId].tsx`'s exact 12-element `collection-items` key.
 */
export function regularCollectionPage0QueryOptions(
  api: Api,
  userId: string,
  collection: Pick<BaseItemDto, "Id" | "DisplayOrder">,
) {
  const collectionId = collection.Id ?? "";
  const defaultSortBy = resolveRegularCollectionDefaultSortBy(collection);
  const sortOrder: SortOrder = "Ascending";
  return infiniteQueryOptions<BaseItemDtoQueryResult | null>({
    queryKey: [
      "collection-items",
      api.basePath,
      userId,
      collectionId,
      false,
      "All",
      [],
      [],
      [],
      [defaultSortBy],
      [sortOrder],
      0,
    ] as const,
    queryFn: async ({ pageParam, signal }) => {
      const response = await getItemsApi(api).getItems(
        {
          userId,
          parentId: collectionId,
          limit: REGULAR_COLLECTION_PAGE_SIZE,
          startIndex: typeof pageParam === "number" ? pageParam : 0,
          sortBy: [defaultSortBy],
          sortOrder: [sortOrder],
          fields: ["PrimaryImageAspectRatio"],
          enableImageTypes: ["Primary", "Backdrop"],
          imageTypeLimit: 1,
          recursive: false,
          genres: [],
          tags: [],
          years: [],
          includeItemTypes: REGULAR_COLLECTION_ALL_TYPES,
        },
        { signal },
      );
      return response.data || null;
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, _pages, lastPageParam) => {
      const count = lastPage?.Items?.length ?? 0;
      if (count === 0) return undefined;
      const next =
        (typeof lastPageParam === "number" ? lastPageParam : 0) + count;
      if (lastPage?.TotalRecordCount && lastPage.TotalRecordCount > 0) {
        return next >= lastPage.TotalRecordCount ? undefined : next;
      }
      return count < REGULAR_COLLECTION_PAGE_SIZE ? undefined : next;
    },
    staleTime: Freshness.catalog,
  });
}

export const PERSON_FILMOGRAPHY_PAGE_SIZE = 16;

function normalizeId(id: string): string {
  return id.replace(/-/g, "").toLowerCase();
}

function isQueryFreshOrFetching(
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
      enableImageTypes: [ImageType.Primary, ImageType.Backdrop],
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
            enableImageTypes: [
              ImageType.Primary,
              ImageType.Thumb,
              ImageType.Backdrop,
            ],
            enableTotalRecordCount: false,
          }),
    },
    { signal },
  );
  return response.data.Items ?? [];
}

/** Fetch a person's slim metadata & overview for mobile Person pages. */
export async function fetchPersonDetail(
  api: Api,
  userId: string,
  personId: string,
  signal?: AbortSignal,
): Promise<BaseItemDto | null> {
  const response = await getItemsApi(api).getItems(
    {
      userId,
      ids: [personId],
      fields: [ItemFields.Overview],
      enableTotalRecordCount: false,
      imageTypeLimit: 1,
      enableImageTypes: [ImageType.Primary, ImageType.Backdrop],
    },
    { signal },
  );
  return response.data.Items?.[0] ?? null;
}

/**
 * Fetch one page of an actor/person's filmography (Movies + Series).
 * Requests `pageSize + 1` with `enableTotalRecordCount: false` to avoid
 * Jellyfin's SQLite `COUNT(*)` join while preserving infinite pagination.
 */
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
      limit: PERSON_FILMOGRAPHY_PAGE_SIZE + 1,
      sortOrder: ["Descending", "Descending", "Ascending"],
      includeItemTypes: ["Movie", "Series"],
      recursive: true,
      fields: ["ParentId", "PrimaryImageAspectRatio"],
      sortBy: ["PremiereDate", "ProductionYear", "SortName"],
      collapseBoxSetItems: false,
      enableTotalRecordCount: false,
      imageTypeLimit: 1,
      enableImageTypes: [ImageType.Primary, ImageType.Backdrop],
    },
    { signal },
  );
  const raw = response.data.Items ?? [];
  const hasMore = raw.length > PERSON_FILMOGRAPHY_PAGE_SIZE;
  const items = hasMore ? raw.slice(0, PERSON_FILMOGRAPHY_PAGE_SIZE) : raw;
  return {
    ...response.data,
    Items: items,
    StartIndex: pageParam,
    TotalRecordCount: hasMore
      ? pageParam + PERSON_FILMOGRAPHY_PAGE_SIZE + 1
      : pageParam + items.length,
  };
}

/**
 * Adult/online-only batched item-detail prefetch.
 * Registers an individual `itemDetailQueryKey` query per ID backed by ONE shared
 * `/Items?ids=...` Promise so tapping any item mid-batch adopts its exact
 * in-flight query with zero duplicate HTTP request.
 */
export async function prefetchBatchItemDetails(
  queryClient: QueryClient,
  api: Api | null | undefined,
  userId: string | null | undefined,
  ids: readonly string[],
): Promise<void> {
  if (!api || !userId || !onlineManager.isOnline() || isKidContentFiltered(api))
    return;

  const seen = new Set<string>();
  const uncached: string[] = [];
  for (const rawId of ids) {
    if (!rawId) continue;
    const norm = normalizeId(rawId);
    if (seen.has(norm)) continue;
    seen.add(norm);
    if (
      isQueryFreshOrFetching(
        queryClient,
        itemDetailQueryKey(rawId, DETAIL_ITEM_FIELDS),
        Freshness.detail,
      )
    ) {
      continue;
    }
    uncached.push(rawId);
  }

  if (uncached.length === 0) return;

  if (uncached.length === 1) {
    const id = uncached[0];
    await queryClient.prefetchQuery({
      queryKey: itemDetailQueryKey(id, DETAIL_ITEM_FIELDS),
      queryFn: ({ signal }) =>
        fetchItemDetail(api, userId, id, signal, DETAIL_ITEM_FIELDS, false),
      staleTime: Freshness.detail,
    });
    return;
  }

  let sharedBatchPromise: Promise<Map<string, BaseItemDto>> | undefined;
  const getBatch = (): Promise<Map<string, BaseItemDto>> => {
    if (!sharedBatchPromise) {
      sharedBatchPromise = getItemsApi(api)
        .getItems({
          userId,
          ids: uncached,
          fields: DETAIL_ITEM_FIELDS,
          enableTotalRecordCount: false,
          imageTypeLimit: 1,
          enableImageTypes: [ImageType.Primary, ImageType.Backdrop],
        })
        .then((response) => {
          const map = new Map<string, BaseItemDto>();
          for (const item of response.data.Items ?? []) {
            if (item.Id) map.set(normalizeId(item.Id), item);
          }
          return map;
        });
    }
    return sharedBatchPromise;
  };

  await Promise.all(
    uncached.map((id) =>
      queryClient.prefetchQuery({
        queryKey: itemDetailQueryKey(id, DETAIL_ITEM_FIELDS),
        queryFn: async (ctx) => {
          const map = await getBatch();
          const found = map.get(normalizeId(id));
          return (
            found ??
            fetchItemDetail(
              api,
              userId,
              id,
              ctx.signal,
              DETAIL_ITEM_FIELDS,
              false,
            )
          );
        },
        staleTime: Freshness.detail,
      }),
    ),
  );
}

/**
 * Adult/online-only batched person-detail prefetch.
 * Shares ONE `/Items?ids=...` Promise across all uncached person IDs while
 * populating each `["item", id, api.basePath, userId]` query entry directly.
 */
export async function prefetchBatchPersonDetails(
  queryClient: QueryClient,
  api: Api | null | undefined,
  userId: string | null | undefined,
  ids: readonly string[],
): Promise<void> {
  if (!api || !userId || !onlineManager.isOnline() || isKidContentFiltered(api))
    return;

  const seen = new Set<string>();
  const uncached: string[] = [];
  for (const rawId of ids) {
    if (!rawId) continue;
    const norm = normalizeId(rawId);
    if (seen.has(norm)) continue;
    seen.add(norm);
    if (
      isQueryFreshOrFetching(
        queryClient,
        ["item", rawId, api.basePath, userId],
        Freshness.person,
      )
    ) {
      continue;
    }
    uncached.push(rawId);
  }

  if (uncached.length === 0) return;

  if (uncached.length === 1) {
    const id = uncached[0];
    await queryClient.prefetchQuery({
      queryKey: ["item", id, api.basePath, userId],
      queryFn: ({ signal }) => fetchPersonDetail(api, userId, id, signal),
      staleTime: Freshness.person,
    });
    return;
  }

  let sharedBatchPromise: Promise<Map<string, BaseItemDto>> | undefined;
  const getBatch = (): Promise<Map<string, BaseItemDto>> => {
    if (!sharedBatchPromise) {
      sharedBatchPromise = getItemsApi(api)
        .getItems({
          userId,
          ids: uncached,
          fields: [ItemFields.Overview],
          enableTotalRecordCount: false,
          imageTypeLimit: 1,
          enableImageTypes: [ImageType.Primary, ImageType.Backdrop],
        })
        .then((response) => {
          const map = new Map<string, BaseItemDto>();
          for (const item of response.data.Items ?? []) {
            if (item.Id) map.set(normalizeId(item.Id), item);
          }
          return map;
        });
    }
    return sharedBatchPromise;
  };

  await Promise.all(
    uncached.map((id) =>
      queryClient.prefetchQuery({
        queryKey: ["item", id, api.basePath, userId],
        queryFn: async (ctx) => {
          const map = await getBatch();
          const found = map.get(normalizeId(id));
          return found ?? fetchPersonDetail(api, userId, id, ctx.signal);
        },
        staleTime: Freshness.person,
      }),
    ),
  );
}

export interface JellyseerrPersonClient {
  axios: { defaults: { baseURL?: string } };
  personDetails(id: number | string, signal?: AbortSignal): Promise<unknown>;
  personCombinedCredits(
    id: number | string,
    signal?: AbortSignal,
  ): Promise<unknown>;
}

/**
 * Prefetch a Jellyseerr/Seerr person's bio details and combined credits in
 * parallel into the exact cache keys read by `jellyseerr/person/[personId].tsx`.
 */
export async function prefetchJellyseerrPerson(
  queryClient: QueryClient,
  jellyseerrApi: JellyseerrPersonClient | null | undefined,
  personId: string | number | null | undefined,
): Promise<void> {
  if (!jellyseerrApi || !onlineManager.isOnline()) return;
  const id = personId != null ? String(personId).trim() : "";
  if (!id) return;

  const baseURL = jellyseerrApi.axios.defaults.baseURL;
  const detailsKey = ["jellyseerr", "person", baseURL, id, "details"] as const;
  const creditsKey = ["jellyseerr", "person", baseURL, id, "credits"] as const;

  const tasks: Promise<unknown>[] = [];
  if (!isQueryFreshOrFetching(queryClient, detailsKey, Freshness.person)) {
    tasks.push(
      queryClient.prefetchQuery({
        queryKey: detailsKey,
        queryFn: ({ signal }) => jellyseerrApi.personDetails(id, signal),
        staleTime: Freshness.person,
      }),
    );
  }
  if (!isQueryFreshOrFetching(queryClient, creditsKey, Freshness.person)) {
    tasks.push(
      queryClient.prefetchQuery({
        queryKey: creditsKey,
        queryFn: ({ signal }) =>
          jellyseerrApi.personCombinedCredits(id, signal),
        staleTime: Freshness.person,
      }),
    );
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

export interface PrefetchItemRouteOptions {
  isOffline?: boolean;
  isTV?: boolean;
  /** Remembered season index for a series (from `seasonIndexAtom`). */
  rememberedSeasonIndex?: number;
  /** Window width for library landing grid sizing (default 390). */
  screenWidth?: number;
  /** Optional saved filter storage for library landing prefetch parity. */
  storage?: LibraryFilterStorage;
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
): Promise<void> {
  const isOffline = options.isOffline ?? false;
  const isTV = options.isTV ?? false;
  if (isOffline || isTV || !api || !user?.Id || !item?.Id) {
    return Promise.resolve();
  }
  if (!onlineManager.isOnline()) return Promise.resolve();

  const userId = user.Id;

  // Kid profile branch: strictly kid-scoped keys with gcTime: 0
  if (user.Policy?.MaxParentalRating != null) {
    const scope = startupSessionKey(api.basePath, userId);
    if (!scope) return Promise.resolve();

    if (item.Type === "Series" || (item.Type === "Season" && item.SeriesId)) {
      const seriesId = item.Type === "Season" ? item.SeriesId! : item.Id;
      const tasks: Promise<unknown>[] = [
        queryClient.prefetchQuery({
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
        }),
        queryClient.prefetchQuery({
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
        }),
      ];
      if (item.Type === "Season" && item.Id) {
        tasks.push(
          queryClient.prefetchQuery({
            queryKey: kidSeasonEpisodesQueryKey(seriesId, item.Id, scope),
            queryFn: ({ signal }) =>
              getTvShowsApi(api)
                .getEpisodes(
                  {
                    userId,
                    seriesId,
                    seasonId: item.Id,
                    isMissing: false,
                    enableUserData: true,
                    fields: ["Overview"],
                    imageTypeLimit: 1,
                    enableImageTypes: [ImageType.Primary],
                  },
                  { signal },
                )
                .then((r) => r.data.Items ?? []),
            staleTime: Freshness.detail,
            gcTime: 0,
          }),
        );
      }
      return Promise.all(tasks).then(() => undefined);
    }

    if (item.Type === "Movie" || item.Type === "Episode") {
      return queryClient
        .prefetchQuery({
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
        })
        .then(() => undefined);
    }
    return Promise.resolve();
  }

  // Adult mobile branch
  if (item.Type === "Series") {
    const seriesId = item.Id;
    const targetSeason =
      options.rememberedSeasonIndex !== undefined &&
      !Number.isNaN(options.rememberedSeasonIndex)
        ? options.rememberedSeasonIndex
        : 1;

    return Promise.all([
      queryClient.prefetchQuery({
        queryKey: ["series", seriesId, false, 0],
        queryFn: ({ signal }) =>
          fetchSeriesDetail(api, userId, seriesId, signal, false),
        staleTime: Freshness.detail,
      }),
      queryClient.prefetchQuery({
        queryKey: ["seasons", seriesId, false, 0],
        queryFn: ({ signal }) =>
          fetchSeriesSeasons(api, userId, seriesId, signal, false),
        staleTime: Freshness.detail,
      }),
      queryClient.prefetchQuery({
        queryKey: ["nextUp", seriesId],
        queryFn: ({ signal }) =>
          fetchNextUpForSeries(api, userId, seriesId, signal, false),
        staleTime: Freshness.default,
      }),
      // Collapse the 2-RTT seasons -> episodes waterfall into RTT 1 and seed the
      // canonical seasonId cache key immediately so SeasonPicker never fires a 2nd RTT.
      queryClient.prefetchQuery({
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
          const resolvedSeasonId = numberedSeasonId(items, targetSeason);
          if (resolvedSeasonId) {
            queryClient.setQueryData(
              seasonEpisodesQueryKey(seriesId, resolvedSeasonId),
              items,
            );
          }
          return items;
        },
        staleTime: Freshness.detail,
      }),
    ]).then(() => undefined);
  }

  if (item.Type === "Season" && item.SeriesId) {
    const seriesId = item.SeriesId;
    const seasonId = item.Id;

    return Promise.all([
      queryClient.prefetchQuery({
        queryKey: ["series", seriesId, false, 0],
        queryFn: ({ signal }) =>
          fetchSeriesDetail(api, userId, seriesId, signal, false),
        staleTime: Freshness.detail,
      }),
      queryClient.prefetchQuery({
        queryKey: ["seasons", seriesId, false, 0],
        queryFn: ({ signal }) =>
          fetchSeriesSeasons(api, userId, seriesId, signal, false),
        staleTime: Freshness.detail,
      }),
      queryClient.prefetchQuery({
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
      }),
      queryClient.prefetchQuery({
        queryKey: ["nextUp", seriesId],
        queryFn: ({ signal }) =>
          fetchNextUpForSeries(api, userId, seriesId, signal, false),
        staleTime: Freshness.default,
      }),
    ]).then(() => undefined);
  }

  if (item.Type === "Person") {
    const personId = item.Id;
    return Promise.all([
      queryClient.prefetchQuery({
        queryKey: ["item", personId, api.basePath, userId],
        queryFn: ({ signal }) =>
          fetchPersonDetail(api, userId, personId, signal),
        staleTime: Freshness.person,
      }),
      queryClient.prefetchInfiniteQuery({
        queryKey: ["actor", "movies", personId, api.basePath, userId],
        queryFn: ({ pageParam, signal }) =>
          fetchPersonFilmographyPage(api, userId, personId, pageParam, signal),
        initialPageParam: 0,
        staleTime: Freshness.person,
      }),
    ]).then(() => undefined);
  }

  if (item.Type === "BoxSet") {
    const isStreaming =
      Array.isArray(item.Tags) && item.Tags.includes(STREAMING_COLLECTION_TAG);
    if (isStreaming) {
      return queryClient
        .prefetchInfiniteQuery(
          streamingCollectionPage0QueryOptions(api, userId, item.Id),
        )
        .then(() => undefined);
    }
    const collectionId = item.Id;
    const tasks: Promise<unknown>[] = [];
    // Regular BoxSets from the Collections library already include Name, Tags,
    // and DisplayOrder; skip redundant GET /Items/{collectionId} to match
    // `collections/[collectionId].tsx`.
    const hasCompleteRegularCard =
      Boolean(item.Name) && Array.isArray(item.Tags);
    const metaKey = ["collection", api.basePath, userId, collectionId] as const;
    if (
      !hasCompleteRegularCard &&
      !isQueryFreshOrFetching(queryClient, metaKey, COLLECTION_META_STALE_MS)
    ) {
      tasks.push(
        queryClient.prefetchQuery({
          queryKey: metaKey,
          queryFn: async ({ signal }) => {
            const response = await getUserLibraryApi(api).getItem(
              { itemId: collectionId, userId },
              { signal },
            );
            return response.data;
          },
          staleTime: COLLECTION_META_STALE_MS,
        }),
      );
    }
    const page0Options = regularCollectionPage0QueryOptions(api, userId, item);
    if (
      !isQueryFreshOrFetching(
        queryClient,
        page0Options.queryKey,
        Freshness.catalog,
      )
    ) {
      tasks.push(queryClient.prefetchInfiniteQuery(page0Options));
    }
    return Promise.all(tasks).then(() => undefined);
  }

  if (item.CollectionType === "livetv") {
    const tasks: Promise<unknown>[] = [];
    const channelsOpts = liveTvChannelsQuery(api, userId);
    if (
      !isQueryFreshOrFetching(
        queryClient,
        channelsOpts.queryKey,
        LIVE_TV_CHANNELS_STALE_MS,
      )
    ) {
      tasks.push(queryClient.prefetchQuery(channelsOpts));
    }
    const onNowKey = ["livetv", api.basePath, userId, "recommended"] as const;
    if (!isQueryFreshOrFetching(queryClient, onNowKey, Freshness.catalog)) {
      tasks.push(
        queryClient.prefetchQuery({
          queryKey: onNowKey,
          queryFn: async ({ signal }) => {
            const res = await getLiveTvApi(api).getRecommendedPrograms(
              {
                userId,
                isAiring: true,
                limit: 24,
                imageTypeLimit: 1,
                enableImageTypes: ["Primary", "Thumb", "Backdrop"],
                enableTotalRecordCount: false,
                fields: ["ChannelInfo", "PrimaryImageAspectRatio"],
              },
              { signal },
            );
            return res.data.Items || [];
          },
          staleTime: Freshness.catalog,
        }),
      );
    }
    return Promise.all(tasks).then(() => undefined);
  }

  if (item.Type === "CollectionFolder" || item.Type === "Playlist") {
    return prefetchLibraryLanding(
      queryClient,
      api,
      userId,
      item,
      options.screenWidth ?? DEFAULT_SCREEN_WIDTH,
      { storage: options.storage },
    );
  }

  if (
    item.Type === "Movie" ||
    item.Type === "Episode" ||
    item.Type === "Video" ||
    item.Type === "MusicVideo"
  ) {
    const tasks: Promise<unknown>[] = [
      queryClient.prefetchQuery({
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
      }),
    ];
    if (item.Type === "Episode" && item.SeriesId && item.SeasonId) {
      tasks.push(
        queryClient.prefetchQuery({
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
        }),
      );
    }
    return Promise.all(tasks).then(() => undefined);
  }

  return Promise.resolve();
}
