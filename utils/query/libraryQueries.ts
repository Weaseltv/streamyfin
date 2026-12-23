import type { Api } from "@jellyfin/sdk";
import type { ItemsApiGetItemsRequest } from "@jellyfin/sdk/lib/generated-client/api/items-api";
import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
  ItemFields,
  ItemFilter,
  ItemSortBy,
  SortOrder,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import {
  infiniteQueryOptions,
  onlineManager,
  type QueryClient,
  queryOptions,
} from "@tanstack/react-query";
import { libraryAccent, NeonBoard } from "@/constants/Colors";
import { Freshness } from "@/constants/queryFreshness";
import type {
  FilterByOption,
  SortByOption,
  SortOrderOption,
} from "@/utils/atoms/filters";
import { groupTag } from "@/utils/collectionGroups";
import { getPreviousLibraryPage } from "@/utils/libraryAlphabet";
import { loadJustAdded, loadJustReleased } from "@/utils/libraryRecommended";
import { libraryGridItemType } from "@/utils/libraryStandIn";

export const LIBRARY_GRID_GAP = 10;
export const LIBRARY_GRID_GUTTER = 16;
const LIBRARY_GRID_MIN_CARD_WIDTH = 100;
const LIBRARY_GRID_TARGET_PAGE_ITEMS = 24;
/**
 * The server looks at no more than three pages' worth of matches for a search,
 * so small pages would hide most of a common word's results.
 */
const LIBRARY_GRID_SEARCH_PAGE_ITEMS = 100;
const DEFAULT_MOBILE_SCREEN_WIDTH = 390;
const MAX_WARM_LIBRARIES = 4;

export const COLLECTIONS_STALE_MS = 10 * 60 * 1000;

export const STANDARD_LIBRARY_FIELDS: ItemFields[] = [
  "PrimaryImageAspectRatio",
  "SortName",
];

// Fast Phase-1 Collections fields: Tags (streaming vs regular BoxSet detection)
// and Settings (attaches DisplayOrder in Jellyfin's DtoService for 0-RTT
// tapped-card stand-in), without ChildCount so Jellyfin skips 676 nested counts.
export const COLLECTIONS_FAST_FIELDS: ItemFields[] = [
  "PrimaryImageAspectRatio",
  "SortName",
  "Tags",
  "Settings",
];

const COLLECTIONS_GRID_FIELDS: ItemFields[] = [
  ...COLLECTIONS_FAST_FIELDS,
  "ChildCount",
];

const VALID_SORT_BY: ReadonlySet<string> = new Set([
  "Default",
  "SortName",
  "CommunityRating",
  "CriticRating",
  "DateCreated",
  "DatePlayed",
  "PlayCount",
  "ProductionYear",
  "Runtime",
  "OfficialRating",
  "PremiereDate",
  "StartDate",
  "AirTime",
  "Studio",
  "Random",
]);

const VALID_SORT_ORDER: ReadonlySet<string> = new Set([
  "Ascending",
  "Descending",
]);

const VALID_FILTER_BY: ReadonlySet<string> = new Set([
  "IsFavoriteOrLiked",
  "IsUnplayed",
  "IsPlayed",
  "Likes",
  "IsFavorite",
  "IsResumable",
]);

const LIVE_SORT_BY: ReadonlySet<string> = new Set([
  "DatePlayed",
  "PlayCount",
  "Random",
]);

const EXCLUDED_WARM_COLLECTION_TYPES: ReadonlySet<string> = new Set([
  "livetv",
  "books",
  "music",
  "musicvideos",
  "audiobooks",
]);

const NON_GRID_COLLECTION_TYPES: ReadonlySet<string> = new Set([
  "livetv",
  "books",
  "music",
  "audiobooks",
]);

const FOUR_K_NAME_RE = /\b4k\b/i;

export interface LibraryFilterStorage {
  getString: (key: string) => string | undefined;
}

export interface LibraryRouteFilterParams {
  libraryId: string;
  sortBy?: string;
  sortOrder?: string;
  filterBy?: string;
}

export interface MobileLibraryFilters {
  sortBy: SortByOption[];
  sortOrder: SortOrderOption[];
  filterBy: FilterByOption[];
  selectedGenres: string[];
  selectedYears: string[];
  selectedTags: string[];
}

/**
 * True when a library opens on the Recommended view (Movies and TV Shows,
 * excluding Stand Up Comedy and Sports, which use a grid directly).
 */
export function isRecommendedLibrary(
  library: Pick<BaseItemDto, "CollectionType" | "Name"> | null | undefined,
): boolean {
  if (!library) return false;
  if (
    library.CollectionType !== "movies" &&
    library.CollectionType !== "tvshows"
  ) {
    return false;
  }
  const accent = libraryAccent(library.CollectionType, library.Name);
  return accent !== NeonBoard.standup && accent !== NeonBoard.sports;
}

/** Synchronous column count for the mobile library poster grid. */
export function libraryGridColumns(screenWidth: number): number {
  return Math.max(
    2,
    Math.floor(
      (screenWidth - LIBRARY_GRID_GUTTER * 2 + LIBRARY_GRID_GAP) /
        (LIBRARY_GRID_MIN_CARD_WIDTH + LIBRARY_GRID_GAP),
    ),
  );
}

/**
 * Whole-row page size targeting 24 items (24 on 3-col phones instead of 36)
 * so prepended pages stay aligned on phones and tablets alike. Searches inside
 * a library use larger pages.
 */
export function libraryGridPageSize(
  screenWidth: number,
  searching = false,
): number {
  const cols = libraryGridColumns(screenWidth);
  const target = searching
    ? LIBRARY_GRID_SEARCH_PAGE_ITEMS
    : LIBRARY_GRID_TARGET_PAGE_ITEMS;
  return Math.ceil(target / cols) * cols;
}

const EMPTY_PREF_MAP: Record<string, never> = {};
const prefMapCache = new Map<
  string,
  { raw: string; parsed: Record<string, unknown> }
>();

function readPreferenceMap<T>(
  prefStorage: LibraryFilterStorage | undefined,
  key: string,
): Record<string, T> {
  const raw = prefStorage?.getString(key);
  if (!raw) return EMPTY_PREF_MAP as Record<string, T>;
  const cached = prefMapCache.get(key);
  if (cached && cached.raw === raw) {
    return cached.parsed as Record<string, T>;
  }
  try {
    const parsed = JSON.parse(raw);
    const map =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : EMPTY_PREF_MAP;
    prefMapCache.set(key, { raw, parsed: map });
    return map as Record<string, T>;
  } catch {
    prefMapCache.set(key, { raw, parsed: EMPTY_PREF_MAP });
    return EMPTY_PREF_MAP as Record<string, T>;
  }
}

/**
 * Resolve a library's initial mobile filters (URL param > saved preference >
 * default). Accepts an optional storage reader so pure unit tests and tap-time
 * prefetchers never pull in MMKV or React Native.
 */
export function resolveInitialMobileFilters(
  params: LibraryRouteFilterParams,
  prefStorage?: LibraryFilterStorage,
): MobileLibraryFilters {
  const { libraryId } = params;
  const sortByPrefs = readPreferenceMap<SortByOption>(
    prefStorage,
    "sortByPreference",
  );
  const sortOrderPrefs = readPreferenceMap<SortOrderOption>(
    prefStorage,
    "sortOrderPreference",
  );
  const filterByPrefs = readPreferenceMap<FilterByOption>(
    prefStorage,
    "filterByPreference",
  );
  const genrePrefs = readPreferenceMap<string[]>(
    prefStorage,
    "genrePreference",
  );
  const yearPrefs = readPreferenceMap<string[]>(prefStorage, "yearPreference");
  const tagPrefs = readPreferenceMap<string[]>(prefStorage, "tagPreference");

  const urlSortBy = params.sortBy;
  const urlSortOrder = params.sortOrder;
  const urlFilterBy = params.filterBy;

  const sortBy: SortByOption[] = [
    (urlSortBy && VALID_SORT_BY.has(urlSortBy)
      ? urlSortBy
      : sortByPrefs[libraryId] || "SortName") as SortByOption,
  ];
  const sortOrder: SortOrderOption[] = [
    (urlSortOrder && VALID_SORT_ORDER.has(urlSortOrder)
      ? urlSortOrder
      : sortOrderPrefs[libraryId] || "Ascending") as SortOrderOption,
  ];
  const filterBy: FilterByOption[] =
    urlFilterBy && VALID_FILTER_BY.has(urlFilterBy)
      ? [urlFilterBy as FilterByOption]
      : filterByPrefs[libraryId]
        ? [filterByPrefs[libraryId]]
        : [];

  return {
    sortBy,
    sortOrder,
    filterBy,
    selectedGenres: genrePrefs[libraryId] ?? [],
    selectedYears: yearPrefs[libraryId] ?? [],
    selectedTags: tagPrefs[libraryId] ?? [],
  };
}

/** Deduplicated Jellyfin `sortBy` list for library grid requests. */
export function deduplicatedSortBy(
  primary: SortByOption | ItemSortBy,
): ItemSortBy[] {
  if (primary === "SortName") {
    return ["SortName", "ProductionYear"];
  }
  if (primary === "ProductionYear") {
    return ["ProductionYear", "SortName"];
  }
  return [primary as ItemSortBy, "SortName", "ProductionYear"];
}

/**
 * Strip heavy unused DTO fields from a BoxSet row so ~676 Collections fit in
 * memory and the offline cache while keeping every field read by the grid,
 * grouping, borders, poster, and tapped-card stand-in.
 */
export function slimCollectionItem(item: BaseItemDto): BaseItemDto {
  const slim: BaseItemDto = {};
  if (item.Id !== undefined) slim.Id = item.Id;
  if (item.Name !== undefined) slim.Name = item.Name;
  if (item.SortName !== undefined) slim.SortName = item.SortName;
  if (item.Type !== undefined) slim.Type = item.Type;
  if (item.ProductionYear !== undefined) {
    slim.ProductionYear = item.ProductionYear;
  }
  if (item.PrimaryImageAspectRatio !== undefined) {
    slim.PrimaryImageAspectRatio = item.PrimaryImageAspectRatio;
  }
  if (item.ImageTags !== undefined) slim.ImageTags = item.ImageTags;
  if (item.BackdropImageTags !== undefined) {
    slim.BackdropImageTags = item.BackdropImageTags;
  }
  if (item.Tags !== undefined) slim.Tags = item.Tags;
  if (item.DisplayOrder !== undefined) slim.DisplayOrder = item.DisplayOrder;
  if (item.UserData !== undefined) slim.UserData = item.UserData;
  if (item.ChildCount !== undefined) slim.ChildCount = item.ChildCount;
  return slim;
}

function normalizeSortOrder(
  sortOrder:
    | SortOrder
    | SortOrderOption
    | readonly (SortOrder | SortOrderOption)[]
    | undefined,
): SortOrder {
  if (Array.isArray(sortOrder)) {
    return (sortOrder[0] as SortOrder | undefined) ?? "Ascending";
  }
  return (sortOrder as SortOrder | undefined) ?? "Ascending";
}

/**
 * Phase-1 Collections query: all BoxSets under the Collections library with
 * single-column `SortName` sorting, no `ChildCount`, no `UserData`, primary
 * image only, and DTO slimming.
 */
export function allCollectionsQueryOptions(
  api: Api | null | undefined,
  userId: string | null | undefined,
  libraryId: string,
  sortOrder:
    | SortOrder
    | SortOrderOption
    | readonly (SortOrder | SortOrderOption)[] = "Ascending",
  options?: { enabled?: boolean },
) {
  const primaryOrder = normalizeSortOrder(sortOrder);
  const sortOrderKey: [SortOrder] = [primaryOrder];
  return queryOptions({
    queryKey: [
      "library-items",
      libraryId,
      "all-collections",
      api?.basePath,
      userId,
      sortOrderKey,
      "plain",
    ] as const,
    queryFn: async ({ signal }): Promise<BaseItemDto[]> => {
      if (!api || !userId || !libraryId) return [];
      const response = await getItemsApi(api).getItems(
        {
          userId,
          parentId: libraryId,
          includeItemTypes: ["BoxSet"],
          recursive: false,
          sortBy: ["SortName"],
          sortOrder: [primaryOrder],
          enableImageTypes: ["Primary"],
          imageTypeLimit: 1,
          fields: COLLECTIONS_FAST_FIELDS,
          enableUserData: false,
          enableTotalRecordCount: false,
        },
        { signal },
      );
      return (response.data.Items ?? []).map(slimCollectionItem);
    },
    enabled: (options?.enabled ?? true) && !!api && !!userId && !!libraryId,
    staleTime: COLLECTIONS_STALE_MS,
  });
}

export interface LibraryGridQueryParams {
  api: Api | null | undefined;
  userId: string | null | undefined;
  libraryId: string;
  collectionType: BaseItemDto["CollectionType"];
  selectedGenres?: string[];
  selectedYears?: string[];
  selectedTags?: string[];
  sortBy?: (SortByOption | ItemSortBy)[];
  sortOrder?: (SortOrderOption | SortOrder)[];
  filterBy?: (FilterByOption | ItemFilter)[];
  searchTerm?: string;
  jumpStart?: number;
  pageSize: number;
  group?: string | null;
  enabled?: boolean;
}

export function isUnfilteredLibraryGrid(params: {
  searchTerm?: string;
  selectedGenres?: readonly string[];
  selectedYears?: readonly string[];
  selectedTags?: readonly string[];
  filterBy?: readonly string[];
  group?: string | null;
}): boolean {
  return (
    !params.searchTerm &&
    (params.selectedGenres?.length ?? 0) === 0 &&
    (params.selectedYears?.length ?? 0) === 0 &&
    (params.selectedTags?.length ?? 0) === 0 &&
    (params.filterBy?.length ?? 0) === 0 &&
    !params.group
  );
}

/** Build the base Jellyfin `getItems` params for a mobile library grid. */
export function buildLibraryGridRequest(params: {
  userId: string | null | undefined;
  libraryId: string;
  collectionType: BaseItemDto["CollectionType"];
  selectedGenres: string[];
  selectedYears: string[];
  selectedTags: string[];
  sortBy: (SortByOption | ItemSortBy)[];
  sortOrder: (SortOrderOption | SortOrder)[];
  filterBy: (FilterByOption | ItemFilter)[];
  searchTerm: string;
  group: string | null;
  enableTotalRecordCount?: boolean;
}): ItemsApiGetItemsRequest {
  const collectionsLibrary = params.collectionType === "boxsets";
  const itemType = libraryGridItemType(params.collectionType);
  const primarySortBy = params.sortBy[0] ?? "SortName";
  const primarySortOrder = (params.sortOrder[0] ?? "Ascending") as SortOrder;
  return {
    userId: params.userId ?? undefined,
    parentId: params.libraryId,
    sortBy: deduplicatedSortBy(primarySortBy),
    sortOrder: [primarySortOrder],
    enableImageTypes: collectionsLibrary
      ? ["Primary"]
      : ["Primary", "Backdrop"],
    filters: params.filterBy as ItemFilter[],
    // BoxSets sit directly under Collections; other libraries need recursive for merged versions.
    recursive: !collectionsLibrary,
    imageTypeLimit: 1,
    fields: collectionsLibrary
      ? COLLECTIONS_GRID_FIELDS
      : STANDARD_LIBRARY_FIELDS,
    genres: params.selectedGenres,
    // A Collections group button filters by its group tag
    tags: params.group ? [groupTag(params.group)] : params.selectedTags,
    years: params.selectedYears.map((year) => Number.parseInt(year, 10)),
    includeItemTypes: itemType ? [itemType] : undefined,
    searchTerm: params.searchTerm || undefined,
    ...(params.enableTotalRecordCount !== undefined
      ? { enableTotalRecordCount: params.enableTotalRecordCount }
      : {}),
  };
}

function libraryGridStaleTime(
  sortBy: readonly string[],
  filterBy: readonly string[],
): number {
  return filterBy.length > 0 || sortBy.some((value) => LIVE_SORT_BY.has(value))
    ? 0
    : Freshness.catalog;
}

/** Set by the kid content guard: how many titles it took out of the response. */
const KID_REMOVED_HEADER = "x-weaselplex-kid-removed";

/** A grid page, with how many of its titles a kid profile may not see. */
export type LibraryGridPage = BaseItemDtoQueryResult & { kidRemoved?: number };

/**
 * Where the next page starts, counted in the server's titles: a page the kid
 * guard shortened is still a full page, not the end of the library.
 */
export function nextLibraryGridPage(
  page: LibraryGridPage | null,
  startIndex: number,
  pageSize: number,
  unfiltered: boolean,
): number | undefined {
  if (!page) return undefined;
  const removed = page.kidRemoved ?? 0;
  const next = startIndex + (page.Items?.length ?? 0) + removed;
  if (next === startIndex) return undefined;
  const total = unfiltered ? 0 : (page.TotalRecordCount ?? 0) + removed;
  if (total > 0) return next >= total ? undefined : next;
  return next - startIndex < pageSize ? undefined : next;
}

/**
 * Shared infinite-query options for mobile library grids (`[libraryId].tsx`,
 * tap-time prefetch, and idle warming). Uses the exact 14-element cache key
 * and skips the SQLite count scan on unfiltered queries. The server then answers
 * with the length of the page as `TotalRecordCount`, so an unfiltered page's
 * total must never be read as the size of the library.
 */
export function libraryGridQueryOptions(params: LibraryGridQueryParams) {
  const {
    api,
    userId,
    libraryId,
    collectionType,
    selectedGenres = [],
    selectedYears = [],
    selectedTags = [],
    sortBy = ["SortName"],
    sortOrder = ["Ascending"],
    filterBy = [],
    searchTerm = "",
    jumpStart = 0,
    pageSize,
    group = null,
    enabled = true,
  } = params;

  const unfiltered = isUnfilteredLibraryGrid({
    searchTerm,
    selectedGenres,
    selectedYears,
    selectedTags,
    filterBy,
    group,
  });

  const request = buildLibraryGridRequest({
    userId,
    libraryId,
    collectionType,
    selectedGenres,
    selectedYears,
    selectedTags,
    sortBy,
    sortOrder,
    filterBy,
    searchTerm,
    group,
    enableTotalRecordCount: !unfiltered,
  });

  const staleTime = libraryGridStaleTime(sortBy, filterBy);

  return infiniteQueryOptions({
    queryKey: [
      "library-items",
      libraryId,
      api?.basePath,
      userId ?? undefined,
      selectedGenres,
      selectedYears,
      selectedTags,
      sortBy,
      sortOrder,
      filterBy,
      searchTerm,
      jumpStart,
      pageSize,
      group,
    ] as const,
    queryFn: async ({ pageParam, signal }): Promise<LibraryGridPage | null> => {
      if (!api || !userId || !libraryId) return null;
      const response = await getItemsApi(api).getItems(
        { ...request, limit: pageSize, startIndex: pageParam },
        { signal },
      );
      if (!response.data) return null;
      const removed = Number(response.headers?.[KID_REMOVED_HEADER]) || 0;
      return removed > 0
        ? { ...response.data, kidRemoved: removed }
        : response.data;
    },
    // Dropped here rather than in queryFn so pages already saved on a phone with
    // a page-length total page on too.
    getNextPageParam: (lastPage, _pages, lastPageParam) =>
      nextLibraryGridPage(lastPage, lastPageParam, pageSize, unfiltered),
    getPreviousPageParam: (_firstPage, _pages, firstPageParam) =>
      getPreviousLibraryPage(firstPageParam, pageSize),
    initialPageParam: jumpStart,
    staleTime,
    enabled: enabled && !!api && !!userId && !!libraryId,
  });
}

export type LibraryRecommendedRowKey = "released" | "added";

/**
 * Shared query options for the above-the-fold Recommended rows (`released` and
 * `added`) on Movies and TV Shows libraries.
 */
export function libraryRecommendedRowQueryOptions(
  api: Api | null | undefined,
  userId: string | null | undefined,
  library: Pick<BaseItemDto, "Id" | "CollectionType">,
  rowKey: LibraryRecommendedRowKey,
) {
  const libraryId = library.Id ?? "";
  const movies = library.CollectionType === "movies";
  return queryOptions({
    queryKey: ["library-recommended", libraryId, userId, rowKey] as const,
    queryFn: async ({ signal }): Promise<BaseItemDto[]> => {
      if (!api || !userId || !libraryId) return [];
      const target = { id: libraryId, movies };
      return rowKey === "released"
        ? loadJustReleased(api, userId, target, signal)
        : loadJustAdded(api, userId, target, signal);
    },
    enabled: !!api && !!userId && !!libraryId,
    staleTime: Freshness.catalog,
  });
}

function warmLibraryRank(view: BaseItemDto): number {
  if (view.CollectionType === "movies" && isRecommendedLibrary(view)) return 0;
  if (view.CollectionType === "tvshows" && isRecommendedLibrary(view)) return 1;
  if (view.CollectionType === "boxsets") return 2;
  if (libraryAccent(view.CollectionType, view.Name) === NeonBoard.standup) {
    return 3;
  }
  return 4;
}

/**
 * Select the top 4 everyday libraries to pre-warm in the background:
 * excludes Live TV, Books, Music, Music Videos, Audiobooks, and 4K LAN-only
 * libraries; orders Movies -> TV Shows -> Collections -> Stand Up / other.
 */
export function prioritizeLibrariesForWarm(
  views: readonly BaseItemDto[],
): BaseItemDto[] {
  return views
    .filter((view) => {
      if (!view.Id) return false;
      const type = view.CollectionType?.toLowerCase();
      if (type && EXCLUDED_WARM_COLLECTION_TYPES.has(type)) return false;
      if (view.Name && FOUR_K_NAME_RE.test(view.Name)) return false;
      return true;
    })
    .map((view, index) => ({ view, index, rank: warmLibraryRank(view) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, MAX_WARM_LIBRARIES)
    .map(({ view }) => view);
}

function shouldSkipPrefetch(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  staleTime: number,
): boolean {
  const state = queryClient.getQueryState(queryKey);
  if (!state) return false;
  if (state.fetchStatus === "fetching") return true;
  if (
    state.status === "success" &&
    !state.isInvalidated &&
    staleTime > 0 &&
    Date.now() - state.dataUpdatedAt < staleTime
  ) {
    return true;
  }
  return false;
}

export interface PrefetchLibraryLandingOptions {
  /** When true, prefetch multi-query landings one request at a time (idle warmers). */
  sequential?: boolean;
  /** Optional saved-preference reader (MMKV) when invoked from mobile runtime. */
  storage?: LibraryFilterStorage;
  /** Optional validity check evaluated between sequential requests. */
  shouldContinue?: () => boolean;
}

/**
 * Prefetch the exact landing query(s) `[libraryId].tsx` opens on for `library`:
 * - Recommended libraries (Movies / TV Shows): `"released"` + `"added"` rows
 * - Collections (`boxsets`): `allCollectionsQueryOptions`
 * - Grid libraries (Stand Up, Sports, 4K, Playlists, etc.): page 0 grid
 *
 * Skips non-grid libraries (`livetv`, `books`, `music`, `audiobooks`) and any
 * query that is already fetching or fresh in `queryClient`.
 */
export async function prefetchLibraryLanding(
  queryClient: QueryClient,
  api: Api,
  userId: string,
  library: BaseItemDto,
  screenWidth = DEFAULT_MOBILE_SCREEN_WIDTH,
  options?: PrefetchLibraryLandingOptions,
): Promise<void> {
  if (!library.Id || !userId || !onlineManager.isOnline()) return;
  const shouldContinue = options?.shouldContinue;
  if (shouldContinue && !shouldContinue()) return;

  if (isRecommendedLibrary(library)) {
    const releasedOpts = libraryRecommendedRowQueryOptions(
      api,
      userId,
      library,
      "released",
    );
    const addedOpts = libraryRecommendedRowQueryOptions(
      api,
      userId,
      library,
      "added",
    );
    const runReleased = () =>
      shouldSkipPrefetch(queryClient, releasedOpts.queryKey, Freshness.catalog)
        ? Promise.resolve()
        : queryClient.prefetchQuery(releasedOpts);
    const runAdded = () =>
      shouldSkipPrefetch(queryClient, addedOpts.queryKey, Freshness.catalog)
        ? Promise.resolve()
        : queryClient.prefetchQuery(addedOpts);

    if (options?.sequential) {
      await runReleased();
      if (shouldContinue && !shouldContinue()) return;
      await runAdded();
    } else {
      await Promise.all([runReleased(), runAdded()]);
    }
    return;
  }

  const collectionType = library.CollectionType?.toLowerCase();
  if (collectionType && NON_GRID_COLLECTION_TYPES.has(collectionType)) {
    return;
  }

  const filters = resolveInitialMobileFilters(
    { libraryId: library.Id },
    options?.storage,
  );

  if (library.CollectionType === "boxsets") {
    const collectionsOpts = allCollectionsQueryOptions(
      api,
      userId,
      library.Id,
      filters.sortOrder[0],
    );
    if (
      shouldSkipPrefetch(
        queryClient,
        collectionsOpts.queryKey,
        COLLECTIONS_STALE_MS,
      )
    ) {
      return;
    }
    await queryClient.prefetchQuery(collectionsOpts);
    return;
  }

  const pageSize = libraryGridPageSize(screenWidth);
  const gridOpts = libraryGridQueryOptions({
    api,
    userId,
    libraryId: library.Id,
    collectionType: library.CollectionType,
    selectedGenres: filters.selectedGenres,
    selectedYears: filters.selectedYears,
    selectedTags: filters.selectedTags,
    sortBy: filters.sortBy,
    sortOrder: filters.sortOrder,
    filterBy: filters.filterBy,
    searchTerm: "",
    jumpStart: 0,
    pageSize,
    group: null,
  });
  const staleTime = libraryGridStaleTime(filters.sortBy, filters.filterBy);
  if (shouldSkipPrefetch(queryClient, gridOpts.queryKey, staleTime)) {
    return;
  }
  await queryClient.prefetchInfiniteQuery(gridOpts);
}
