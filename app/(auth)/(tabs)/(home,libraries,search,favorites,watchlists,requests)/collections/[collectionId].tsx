import { Feather } from "@expo/vector-icons";
import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
  BaseItemKind,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  getFilterApi,
  getItemsApi,
  getUserLibraryApi,
} from "@jellyfin/sdk/lib/utils/api";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  type Query,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useIsFocused, useLocalSearchParams, useNavigation } from "expo-router";
import { useAtomValue } from "jotai";
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  FlatList,
  InteractionManager,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
  type ViewToken,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/Button";
import {
  type QuickList,
  QuickListRow,
  TypeButtonRow,
} from "@/components/common/BrowseButtonRows";
import { Chip } from "@/components/common/Chip";
import { Text } from "@/components/common/Text";
import {
  getItemNavigation,
  TouchableItemRouter,
} from "@/components/common/TouchableItemRouter";
import { FilterButton } from "@/components/filters/FilterButton";
import { ItemCardText } from "@/components/ItemCardText";
import { Loader } from "@/components/Loader";
import { LibraryAlphabetPicker } from "@/components/library/LibraryAlphabetPicker";
import { ItemPoster } from "@/components/posters/ItemPoster";
import { StreamingServiceHeader } from "@/components/streaming/StreamingServiceHeader";
import { NeonBoard } from "@/constants/Colors";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import { useAvailableItemFilters } from "@/hooks/useAvailableItemFilters";
import { useManualRefresh } from "@/hooks/useManualRefresh";
import { useRefreshLibraryOnFocus } from "@/hooks/useRefreshLibraryOnFocus";
import { useTappedCard } from "@/hooks/useTappedCard";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  SortByOption,
  SortOrderOption,
  sortOptions,
  sortOrderOptions,
} from "@/utils/atoms/filters";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import type { TVOptionItem } from "@/utils/atoms/tvOptionModal";
import {
  cachedJustWatchLists,
  cachedServiceCodes,
  JUSTWATCH_STREAMING_PREFS,
  loadRankedItems,
} from "@/utils/justWatchLists";
import {
  ALPHABET_RAIL_WIDTH,
  getLibraryLetter,
  getNextLibraryPage,
  getPreviousLibraryPage,
} from "@/utils/libraryAlphabet";
import { markNavTap, useNavTimingStage } from "@/utils/navTiming";
import {
  isPendingTile,
  nearLoadedEnd,
  pagedGridAhead,
} from "@/utils/pagedGrid";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { holdsSinglePage, trimToFirstPage } from "@/utils/query/firstPageOnly";
import { loadRandomItem } from "@/utils/randomItem";
import {
  loadStreamingCollectionAlphabet,
  loadStreamingCollectionItems,
  STREAMING_COLLECTION_TAG,
  STREAMING_FIRST_PAGE_SIZE,
  type StreamingMediaType,
  streamingService,
  streamingServiceCode,
} from "@/utils/streamingCollections";
import { holdTappedCard } from "@/utils/tappedCard";

const tvCollectionModules = Platform.isTV
  ? {
      TVFilterButton: (
        require("@/components/tv/TVFilterButton") as typeof import("@/components/tv/TVFilterButton")
      ).TVFilterButton,
      TVPosterCard: (
        require("@/components/tv/TVPosterCard") as typeof import("@/components/tv/TVPosterCard")
      ).TVPosterCard,
      useScaledTVPosterSizes: (
        require("@/constants/TVPosterSizes") as typeof import("@/constants/TVPosterSizes")
      ).useScaledTVPosterSizes,
      useTVItemActionModal: (
        require("@/hooks/useTVItemActionModal") as typeof import("@/hooks/useTVItemActionModal")
      ).useTVItemActionModal,
      useTVOptionModal: (
        require("@/hooks/useTVOptionModal") as typeof import("@/hooks/useTVOptionModal")
      ).useTVOptionModal,
      ScreenOrientation:
        require("@/packages/expo-screen-orientation") as typeof import("@/packages/expo-screen-orientation"),
    }
  : null;

/** What a collection's ALL / MOVIES / SHOWS list, as on the TV (SHOWS takes episodes too). */
const collectionTypes = (mediaType: StreamingMediaType): BaseItemKind[] =>
  mediaType === "Movie"
    ? ["Movie"]
    : mediaType === "Series"
      ? ["Series", "Season", "Episode"]
      : ["Movie", "Series", "Season", "Episode", "Video", "BoxSet"];

const TV_ITEM_GAP = 16;
const TV_SCALE_PADDING = 20;
const COLLECTION_META_STALE_MS = 10 * 60 * 1000;

const STREAMING_SORT_BY_KEYS: SortByOption[] = [
  SortByOption.SortName,
  SortByOption.DateCreated,
  SortByOption.PremiereDate,
];
const ALL_SORT_BY_KEYS: SortByOption[] = sortOptions.map((s) => s.key);
const SORT_ORDER_KEYS: SortOrderOption[] = sortOrderOptions.map((s) => s.key);

const SEPARATOR_STYLE = { width: 10, height: 10 } as const;
const GridItemSeparator = () => <View style={SEPARATOR_STYLE} />;

const FILTER_BAR_CONTENT_STYLE = {
  display: "flex",
  paddingHorizontal: 15,
  paddingVertical: 16,
  flexDirection: "row",
  gap: 8,
} as const;
const COLLECTION_MVCP = { disabled: true } as const;
const EMPTY_STRINGS: string[] = [];
const RESET_ICON = <Feather name='x' size={13} color='white' />;

const FLEX_ONE_STYLE = { flex: 1 } as const;
const ERROR_CONTAINER_STYLE = {
  flex: 1,
  justifyContent: "center",
  paddingHorizontal: 24,
  gap: 12,
} as const;
const LIST_FAILED_STYLE = {
  paddingTop: 40,
  paddingHorizontal: 24,
  gap: 12,
} as const;
const LIST_PENDING_STYLE = { paddingTop: 40, alignItems: "center" } as const;

const CELL_PORTRAIT_STYLE = { width: "100%", marginBottom: 4 } as const;
const CELL_LANDSCAPE_STYLE = { width: "100%", marginBottom: 16 } as const;
const COL_START_STYLE = { alignSelf: "flex-start", width: "89%" } as const;
const COL_CENTER_STYLE = { alignSelf: "center", width: "89%" } as const;
const COL_END_STYLE = { alignSelf: "flex-end", width: "89%" } as const;

function resolveCollectionDefaults(
  collection: BaseItemDto | null | undefined,
  isTV: boolean,
): {
  isStreaming: boolean;
  defaultSortBy: SortByOption;
  defaultSortOrder: SortOrderOption;
} {
  const isStreaming =
    !isTV && collection?.Tags?.includes(STREAMING_COLLECTION_TAG) === true;
  const defaultSortBy =
    !isStreaming && collection?.DisplayOrder
      ? SortByOption[collection.DisplayOrder as keyof typeof SortByOption] ||
        SortByOption.PremiereDate
      : SortByOption.PremiereDate;
  const defaultSortOrder = isStreaming
    ? SortOrderOption.Descending
    : SortOrderOption.Ascending;
  return { isStreaming, defaultSortBy, defaultSortOrder };
}

/**
 * Isolated alphabet rail wrapper so vertical scrolling updates ONLY the rail's
 * `top` offset without re-rendering the parent collection grid or header.
 */
const AlphabetRailOverlay = memo(function AlphabetRailOverlay({
  railTopRef,
  railTopListenerRef,
  accent,
  activeLetter,
  availableLetters,
  descending,
  loading,
  failed,
  pickerOpen,
  onOpen,
  onClose,
  onRetry,
  onSelect,
}: {
  railTopRef: React.MutableRefObject<number>;
  railTopListenerRef: React.MutableRefObject<((top: number) => void) | null>;
  accent: string;
  activeLetter?: string;
  availableLetters: readonly string[];
  descending: boolean;
  loading: boolean;
  failed: boolean;
  pickerOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  onRetry: () => void;
  onSelect: (letter: string) => void;
}) {
  const [top, setTop] = useState(() => railTopRef.current);
  useEffect(() => {
    setTop(railTopRef.current);
    railTopListenerRef.current = setTop;
    return () => {
      if (railTopListenerRef.current === setTop) {
        railTopListenerRef.current = null;
      }
    };
  }, [railTopRef, railTopListenerRef]);

  return (
    <LibraryAlphabetPicker
      accent={accent}
      activeLetter={activeLetter}
      availableLetters={availableLetters}
      descending={descending}
      top={top}
      loading={loading}
      failed={failed}
      pickerOpen={pickerOpen}
      onOpen={onOpen}
      onClose={onClose}
      onRetry={onRetry}
      onSelect={onSelect}
    />
  );
});

const MobileCollectionPage: React.FC<{ collectionId: string }> = ({
  collectionId,
}) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const router = useRouter();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isPortrait = screenHeight >= screenWidth;

  const { t } = useTranslation();

  // Phones: a Streaming Services card on Home or a Collections Library card
  // carries Name, Tags (and Overview / DisplayOrder), letting the page draw
  // its head and start loading titles synchronously on Render 1.
  const tappedService = useTappedCard("collection", collectionId, true);
  const cachedStreamingCollection = useMemo(() => {
    if (!api?.basePath || !user?.Id || !collectionId) return undefined;
    const list = queryClient.getQueryData<BaseItemDto[]>([
      "home",
      "streaming",
      api.basePath,
      user.Id,
    ]);
    return list?.find((item) => item.Id === collectionId);
  }, [queryClient, api?.basePath, user?.Id, collectionId]);

  const hasCompleteTappedStreaming =
    !isPhoneKid(user) &&
    Boolean(tappedService?.Name) &&
    typeof tappedService?.Overview === "string" &&
    Array.isArray(tappedService?.Tags) &&
    tappedService.Tags.includes(STREAMING_COLLECTION_TAG);

  // Regular BoxSets from the Collections library already carry Id, Name, Tags,
  // and DisplayOrder; skip the redundant GET /Items/{collectionId}.
  const hasCompleteTappedRegular =
    !isPhoneKid(user) &&
    Boolean(tappedService?.Name) &&
    Array.isArray(tappedService?.Tags) &&
    !tappedService.Tags.includes(STREAMING_COLLECTION_TAG);

  const {
    data: fetchedCollection,
    isLoading: collectionLoading,
    isError: collectionError,
    isFetching: fetchingCollection,
    refetch: refetchCollection,
  } = useQuery({
    queryKey: ["collection", api?.basePath, user?.Id, collectionId],
    queryFn: async ({ signal }) => {
      if (!api) return null;
      const response = await getUserLibraryApi(api).getItem(
        {
          itemId: collectionId,
          userId: user?.Id,
        },
        { signal },
      );
      return response.data;
    },
    enabled:
      !!api &&
      !!user?.Id &&
      !!collectionId &&
      !hasCompleteTappedStreaming &&
      !hasCompleteTappedRegular,
    staleTime: COLLECTION_META_STALE_MS,
  });

  const collection =
    fetchedCollection ?? tappedService ?? cachedStreamingCollection;
  const isCollectionLoading = collectionLoading && !collection;

  const { isStreaming, defaultSortBy, defaultSortOrder } =
    resolveCollectionDefaults(collection, false);

  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [selectedYears, setSelectedYears] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [mediaType, setMediaType] = useState<StreamingMediaType>("All");
  // Streaming pages: POPULAR / TRENDING / TOP 10 / NEW, NEW by default (TV)
  const [quickList, setQuickList] = useState<QuickList>("NEW");
  const [randomBusy, setRandomBusy] = useState(false);

  // Initialize sortBy, sortOrder, and filterScope synchronously on Render 1
  // when `collection` is already known from tappedCard/cache — eliminating the
  // Render-2 FlashList + 60KB SvgXml remount and 2-RTT Regular Collection waterfall.
  const [sortBy, setSortByState] = useState<SortByOption[]>(() => [
    defaultSortBy,
  ]);
  const [sortOrder, setSortOrderState] = useState<SortOrderOption[]>(() => [
    defaultSortOrder,
  ]);
  const [filterScope, setFilterScope] = useState<string | null>(() =>
    collection ? collectionId : null,
  );
  const userEditedSortRef = useRef(false);

  const setSortBy = useCallback((value: SortByOption[]) => {
    userEditedSortRef.current = true;
    setSortByState(value);
  }, []);
  const setSortOrder = useCallback((value: SortOrderOption[]) => {
    userEditedSortRef.current = true;
    setSortOrderState(value);
  }, []);

  useEffect(() => {
    if (!collection) return;
    if (filterScope !== collectionId) {
      userEditedSortRef.current = false;
      setSelectedGenres([]);
      setSelectedYears([]);
      setSelectedTags([]);
      setMediaType("All");
      setQuickList("NEW");
      setSortByState([defaultSortBy]);
      setSortOrderState([defaultSortOrder]);
      setFilterScope(collectionId);
      return;
    }
    // If the full server record arrived with a different DisplayOrder while
    // the viewer hasn't picked a sort, adopt it cleanly.
    if (!userEditedSortRef.current) {
      setSortByState((prev) =>
        prev[0] === defaultSortBy ? prev : [defaultSortBy],
      );
      setSortOrderState((prev) =>
        prev[0] === defaultSortOrder ? prev : [defaultSortOrder],
      );
    }
  }, [collectionId, collection, defaultSortBy, defaultSortOrder, filterScope]);

  // A streaming service's brand colour drives its page's buttons, as on the
  // TV; other collections are in the Collections yellow.
  const service = isStreaming ? streamingService(collection?.Name) : null;
  const accent = isStreaming
    ? (service?.brand ?? NeonBoard.volt)
    : NeonBoard.collections;
  useSetPageAccent(accent, !!collection);

  // The code keying its POPULAR / TRENDING / TOP 10, from the server's
  // `service_codes` (owner, 2026-10-16: new services need no app release);
  // the built-in table until they're read, or if they can't be
  const { data: serverCodes } = useQuery({
    queryKey: ["streaming-service-codes", api?.basePath, user?.Id],
    queryFn: () => (api && user?.Id ? cachedServiceCodes(api, user.Id) : null),
    enabled: isStreaming && !!api && !!user?.Id,
    staleTime: Freshness.catalog,
  });
  const listCode =
    isStreaming && collection
      ? streamingServiceCode(collection, serverCodes)
      : null;

  const lastTitleRef = useRef("");
  useEffect(() => {
    const nextTitle = collection?.Name || "";
    if (lastTitleRef.current === nextTitle) return;
    lastTitleRef.current = nextTitle;
    navigation.setOptions({ title: nextTitle });
  }, [navigation, collection?.Name]);

  const hasActiveFilters =
    selectedGenres.length > 0 ||
    selectedYears.length > 0 ||
    selectedTags.length > 0 ||
    mediaType !== "All" ||
    sortBy[0] !== defaultSortBy ||
    sortOrder[0] !== defaultSortOrder;
  const resetCollectionFilters = useCallback(() => {
    userEditedSortRef.current = false;
    setSelectedGenres([]);
    setSelectedYears([]);
    setSelectedTags([]);
    setMediaType("All");
    setSortByState([defaultSortBy]);
    setSortOrderState([defaultSortOrder]);
  }, [defaultSortBy, defaultSortOrder]);

  // Streaming pages start with a light 24-item page (matching Wave 3A's
  // tap/idle prefetch key & size) and load 300-item pages on scroll.
  const pageSize = isStreaming ? 300 : 18;
  const firstPageSize = isStreaming ? STREAMING_FIRST_PAGE_SIZE : pageSize;
  const ranked = isStreaming && !!listCode && quickList !== "NEW";
  const nameSorted =
    isStreaming && !ranked && sortBy[0] === SortByOption.SortName;
  const filterSignature = JSON.stringify([
    api?.basePath,
    user?.Id,
    collectionId,
    mediaType,
    sortBy,
    sortOrder,
  ]);
  const [jump, setJump] = useState<{ signature: string; startIndex: number }>();
  const jumpStart =
    nameSorted && jump?.signature === filterSignature ? jump.startIndex : 0;
  const flashListRef = useRef<FlashListRef<BaseItemDto>>(null);
  const pendingJumpRef = useRef<string | undefined>(undefined);
  const [activeLetter, setActiveLetter] = useState<string>();
  const [pickerOpen, setPickerOpen] = useState(false);

  // Track header height & scroll offset in refs so scrolling NEVER re-renders
  // the full collection page; only the isolated AlphabetRailOverlay updates.
  const headerHeightRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const railTopRef = useRef(8);
  const railTopListenerRef = useRef<((top: number) => void) | null>(null);
  const updateRailTop = useCallback((nextTop: number) => {
    const rounded = Math.round(nextTop);
    if (rounded === railTopRef.current) return;
    railTopRef.current = rounded;
    railTopListenerRef.current?.(rounded);
  }, []);

  const nrOfCols = isPortrait ? 3 : 5;
  // Each poster fills its column's 89 % cell, so narrow phones don't clip it
  const posterWidth = Math.floor((screenWidth / nrOfCols) * 0.89);

  const fetchItems = useCallback(
    async ({
      pageParam,
      signal,
    }: {
      pageParam: number;
      signal: AbortSignal;
    }): Promise<BaseItemDtoQueryResult | null> => {
      if (!api || !user?.Id || !collection) return null;

      if (isStreaming)
        return loadStreamingCollectionItems(api, user.Id, collectionId, {
          mediaType,
          sortBy: sortBy[0],
          sortOrder: sortOrder[0],
          startIndex: pageParam,
          // The list's first 24 titles are always their own page, unless a
          // jump landed a full page or more down (see jumpToLetter), so the
          // pages before and after a jump line up without overlapping.
          limit:
            pageParam === 0 && jumpStart <= firstPageSize
              ? firstPageSize
              : pageSize,
          signal,
        });

      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          parentId: collectionId,
          limit: pageSize,
          startIndex: pageParam,
          // Set one ordering at a time. As collections do not work correctly with multiple.
          sortBy: [sortBy[0]],
          sortOrder: [sortOrder[0]],
          fields: ["PrimaryImageAspectRatio"],
          enableImageTypes: ["Primary", "Backdrop"],
          imageTypeLimit: 1,
          // The collection's own members, as on the TV. Recursing also
          // returned every season of every show in it, and its "Top 25
          // Episodes" collections hold episodes.
          recursive: false,
          genres: selectedGenres,
          tags: selectedTags,
          years: selectedYears.map((year) => Number.parseInt(year, 10)),
          includeItemTypes: collectionTypes(mediaType),
        },
        { signal },
      );

      return response.data || null;
    },
    [
      api,
      user?.Id,
      collection,
      collectionId,
      selectedGenres,
      selectedYears,
      selectedTags,
      sortBy,
      sortOrder,
      isStreaming,
      mediaType,
      pageSize,
      firstPageSize,
      jumpStart,
    ],
  );

  const {
    data,
    fetchNextPage,
    hasNextPage,
    fetchPreviousPage,
    hasPreviousPage,
    isFetching,
    refetch,
    isError: itemsError,
  } = useInfiniteQuery({
    queryKey: [
      "collection-items",
      api?.basePath,
      user?.Id,
      collectionId,
      isStreaming,
      mediaType,
      selectedGenres,
      selectedYears,
      selectedTags,
      sortBy,
      sortOrder,
      jumpStart,
    ],
    queryFn: fetchItems,
    getNextPageParam: (lastPage, _pages, lastPageParam) =>
      getNextLibraryPage(lastPage, lastPageParam),
    getPreviousPageParam: (_firstPage, _pages, firstPageParam) =>
      nameSorted ? getPreviousLibraryPage(firstPageParam, pageSize) : undefined,
    initialPageParam: jumpStart,
    staleTime: Freshness.catalog,
    refetchInterval: (query) =>
      isStreaming && isFocused && holdsSinglePage(query.state.data)
        ? Freshness.catalog
        : false,
    enabled:
      !ranked &&
      !!api &&
      !!user?.Id &&
      !!collection &&
      filterScope === collectionId,
  });

  // POPULAR / TRENDING / TOP 10: the lists the media server saves for every
  // member (`justwatch-streaming`), in ranked order, filtered by type here;
  // TOP 10 is the first 10 after the type filter, as on the TV.
  const { data: rankedItems, isFetching: rankedFetching } = useQuery({
    queryKey: [
      "collection-ranked",
      api?.basePath,
      user?.Id,
      collectionId,
      quickList,
      listCode,
    ],
    queryFn: async ({ signal }) => {
      if (!api || !user?.Id || !listCode) return [];
      const lists = await cachedJustWatchLists(
        api,
        user.Id,
        JUSTWATCH_STREAMING_PREFS,
      );
      const ids = lists[`service_${quickList.toLowerCase()}_${listCode}`] ?? [];
      return loadRankedItems(api, user.Id, ids, ids.length, signal);
    },
    enabled: ranked && !!api && !!user?.Id,
    staleTime: Freshness.catalog,
  });
  const rankedVisible = useMemo(() => {
    const items = (rankedItems ?? []).filter(
      (item) => mediaType === "All" || item.Type === mediaType,
    );
    return quickList === "TOP_10" ? items.slice(0, 10) : items;
  }, [rankedItems, mediaType, quickList]);

  // RANDOM: one random title from the server with this page's filters, opened
  // (never played), as on the TV
  const openRandom = useCallback(async () => {
    if (!api || !user?.Id || randomBusy) return;
    setRandomBusy(true);
    try {
      const item = await loadRandomItem(api, {
        userId: user.Id,
        parentId: collectionId,
        recursive: false,
        includeItemTypes: isStreaming
          ? mediaType === "All"
            ? ["Movie", "Series"]
            : [mediaType]
          : collectionTypes(mediaType),
        ...(isStreaming
          ? {}
          : {
              genres: selectedGenres,
              tags: selectedTags,
              years: selectedYears.map((year) => Number.parseInt(year, 10)),
            }),
      });
      if (item) {
        const nav = getItemNavigation(item, "(home)");
        markNavTap(nav);
        const card = holdTappedCard(item);
        router.push(
          (card && "params" in nav
            ? { ...nav, params: { ...nav.params, card } }
            : nav) as any,
        );
      }
    } finally {
      setRandomBusy(false);
    }
  }, [
    api,
    user?.Id,
    randomBusy,
    collectionId,
    isStreaming,
    mediaType,
    selectedGenres,
    selectedTags,
    selectedYears,
    router,
  ]);

  const collectionKeys = useMemo(
    () => [["collection-items", api?.basePath, user?.Id, collectionId]],
    [api?.basePath, user?.Id, collectionId],
  );
  const streamingRef = useRef(isStreaming);
  streamingRef.current = isStreaming;
  // Returning to a streaming page refreshes it on the same condition
  const refreshOnReturn = useCallback(
    (query: Query) =>
      !streamingRef.current || holdsSinglePage(query.state.data),
    [],
  );
  useRefreshLibraryOnFocus(collectionKeys, Freshness.catalog, refreshOnReturn);
  // A closed streaming page keeps its first page only, so the next visit
  // refreshes one page rather than everything that was scrolled through
  useEffect(() => {
    const [queryKey] = collectionKeys;
    return () => {
      if (streamingRef.current) trimToFirstPage(queryClient, queryKey);
    };
  }, [queryClient, collectionKeys]);

  const flatData = useMemo(() => {
    if (ranked) return rankedVisible;
    return (
      (data?.pages.flatMap((p) => p?.Items).filter(Boolean) as BaseItemDto[]) ||
      []
    );
  }, [data, ranked, rankedVisible]);

  // Phones draw the page's head as soon as the collection is known and show
  // loading, failure and retry for its titles in the list area below it.
  const itemsFailed = !ranked && itemsError && flatData.length === 0;
  const itemsPending = !ranked && !data && !itemsError;

  // Defer available filter facets & alphabet index behind InteractionManager
  // + 250ms once page 1 settles so secondary queries never contend with initial
  // grid paint. Tapping A–Z or touching the filter bar enables them immediately.
  const [postPageReady, setPostPageReady] = useState(false);
  const enablePostPageNow = useCallback(() => setPostPageReady(true), []);
  const prevPostPageCollectionRef = useRef(collectionId);
  useEffect(() => {
    if (prevPostPageCollectionRef.current === collectionId) return;
    prevPostPageCollectionRef.current = collectionId;
    setPostPageReady(false);
  }, [collectionId]);

  const page1Ready =
    !!collection && (flatData.length > 0 || (!ranked && !itemsPending));

  useEffect(() => {
    if (!page1Ready || postPageReady) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handle = InteractionManager.runAfterInteractions(() => {
      timer = setTimeout(() => setPostPageReady(true), 250);
    });
    return () => {
      handle.cancel();
      if (timer !== null) clearTimeout(timer);
    };
  }, [page1Ready, postPageReady]);

  const { data: availableFilters } = useAvailableItemFilters(
    collectionId,
    !!collection &&
      !isStreaming &&
      (flatData.length > 0 || !itemsPending) &&
      postPageReady,
  );

  useNavTimingStage("collection", collectionId, "content", !!collection);
  useNavTimingStage(
    "collection",
    collectionId,
    "full",
    flatData.length > 0 ||
      (ranked
        ? !rankedFetching && rankedItems !== undefined
        : !itemsPending && !isFetching),
  );

  // Phones: a tile for each title of the next page, so a fast scroll runs on
  // over them instead of stopping at the last loaded title. Left out when the
  // last request failed, so the list ends where the titles do.
  const ahead = useMemo(
    () =>
      ranked || itemsError
        ? { firstIndex: 0, pending: [] }
        : pagedGridAhead(data, firstPageSize, !!hasNextPage),
    [ranked, itemsError, data, firstPageSize, hasNextPage],
  );
  const listData = useMemo(
    () => (ahead.pending.length ? [...flatData, ...ahead.pending] : flatData),
    [flatData, ahead.pending],
  );
  // The next page is asked for while the viewer is still well short of the
  // last loaded title, and again for as long as they stay that close. Read
  // through a ref so scrolling does not re-render the page.
  const lastVisibleRef = useRef(0);
  const loadAhead = useRef({
    canLoad: false,
    loaded: 0,
    pageSize,
    fetchNextPage,
  });
  loadAhead.current = {
    canLoad: !ranked && !!hasNextPage && !isFetching && !itemsError,
    loaded: flatData.length,
    pageSize,
    fetchNextPage,
  };
  const loadMoreIfNear = useCallback(() => {
    const state = loadAhead.current;
    if (
      state.canLoad &&
      nearLoadedEnd(lastVisibleRef.current, state.loaded, state.pageSize)
    ) {
      void state.fetchNextPage({ cancelRefetch: false });
    }
  }, []);

  const {
    data: alphabet,
    isFetching: isAlphabetFetching,
    isError: alphabetError,
    refetch: refetchAlphabet,
  } = useQuery({
    queryKey: ["collection-alphabet", filterSignature],
    queryFn: ({ signal }) => {
      if (!api || !user?.Id) throw new Error("No collection server available");
      return loadStreamingCollectionAlphabet(
        api,
        user.Id,
        collectionId,
        mediaType,
        sortOrder[0],
        signal,
      );
    },
    enabled:
      nameSorted &&
      !!api &&
      !!user?.Id &&
      filterScope === collectionId &&
      flatData.length > 0 &&
      postPageReady,
    staleTime: Freshness.libraryCount,
  });
  const { refreshing, onRefresh } = useManualRefresh(() => {
    // Pulling down on a streaming page starts again from its first page
    // rather than replaying every loaded page
    if (isStreaming) trimToFirstPage(queryClient, collectionKeys[0]);
    return Promise.all([
      refetch({ throwOnError: true }),
      nameSorted ? refetchAlphabet({ throwOnError: true }) : undefined,
    ]);
  });
  const showAlphabet =
    nameSorted &&
    (data?.pages[0]?.TotalRecordCount ?? alphabet?.totalCount ?? 0) > 18;
  const availableLetters = useMemo(
    () => alphabet?.entries.map((entry) => entry.letter) ?? [],
    [alphabet],
  );
  const scrollToPendingLetter = useCallback(() => {
    const id = pendingJumpRef.current;
    if (!id || isFetching) return;
    const index = flatData.findIndex((item) => item.Id === id);
    if (index < 0) {
      // Monday's membership refresh can move/remove an indexed title.
      if (data?.pages.length && !itemsError) {
        pendingJumpRef.current = undefined;
        setJump(undefined);
        void refetchAlphabet();
      }
      return;
    }
    if (!flashListRef.current) return;
    pendingJumpRef.current = undefined;
    void flashListRef.current.scrollToIndex({
      index,
      animated: false,
      viewPosition: 0,
    });
  }, [flatData, isFetching, data, itemsError, refetchAlphabet]);
  const jumpToLetter = useCallback(
    (letter: string) => {
      const entry = alphabet?.entries.find((entry) => entry.letter === letter);
      if (!entry) return;
      pendingJumpRef.current = entry.itemId;
      setActiveLetter(letter);
      const index = flatData.findIndex((item) => item.Id === entry.itemId);
      if (index >= 0 && flashListRef.current) {
        pendingJumpRef.current = undefined;
        void flashListRef.current.scrollToIndex({
          index,
          animated: false,
          viewPosition: 0,
        });
      } else {
        // Open at the page holding the letter: the small first page, the
        // page straight after it, or a full page further down.
        setJump({
          signature: filterSignature,
          startIndex:
            entry.index < firstPageSize
              ? 0
              : entry.index < pageSize
                ? firstPageSize
                : Math.floor(entry.index / pageSize) * pageSize,
        });
      }
    },
    [alphabet, flatData, filterSignature, pageSize, firstPageSize],
  );
  useEffect(scrollToPendingLetter, [scrollToPendingLetter]);
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<BaseItemDto>[] }) => {
      let last = -1;
      for (const entry of viewableItems) {
        if (entry.isViewable && (entry.index ?? -1) > last) last = entry.index!;
      }
      if (last >= 0) {
        lastVisibleRef.current = last;
        loadMoreIfNear();
      }
      if (pendingJumpRef.current) return;
      // A tile for a title not loaded yet has no name to take a letter from
      const first = viewableItems.find(
        (entry) => entry.isViewable && !isPendingTile(entry.item),
      );
      if (first) setActiveLetter(getLibraryLetter(first.item));
    },
    [loadMoreIfNear],
  );
  // A new list starts from its top; a page that has just arrived may already
  // be too few for where the viewer is.
  useEffect(() => {
    lastVisibleRef.current = 0;
  }, [filterSignature, ranked]);
  useEffect(loadMoreIfNear, [
    loadMoreIfNear,
    isFetching,
    hasNextPage,
    flatData.length,
  ]);
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 20 }).current;
  const pendingScrollTopRef = useRef(false);
  const listResetKey = `${filterSignature}:${ranked ? quickList : "NEW"}:${selectedGenres.join(",")}:${selectedYears.join(",")}:${selectedTags.join(",")}`;
  const prevListResetKeyRef = useRef(listResetKey);
  useEffect(() => {
    if (prevListResetKeyRef.current === listResetKey) return;
    prevListResetKeyRef.current = listResetKey;
    setJump(undefined);
    setPickerOpen(false);
    setActiveLetter(undefined);
    pendingJumpRef.current = undefined;
    flashListRef.current?.scrollToOffset({ offset: 0, animated: false });
    pendingScrollTopRef.current = true;
  }, [listResetKey]);
  useEffect(() => {
    if (
      pendingScrollTopRef.current &&
      !(ranked ? rankedFetching : isFetching)
    ) {
      pendingScrollTopRef.current = false;
      flashListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [isFetching, ranked, rankedFetching, flatData]);

  const pendingTileStyle = useMemo(
    () => ({
      width: posterWidth,
      height: Math.round((posterWidth * 15) / 10),
      borderWidth: 1,
      borderColor: NeonBoard.line,
      backgroundColor: NeonBoard.card2,
    }),
    [posterWidth],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: BaseItemDto; index: number }) => {
      const cell = isPortrait ? CELL_PORTRAIT_STYLE : CELL_LANDSCAPE_STYLE;
      const column =
        index % nrOfCols === 0
          ? COL_END_STYLE
          : (index + 1) % nrOfCols === 0
            ? COL_START_STYLE
            : COL_CENTER_STYLE;
      // A title not loaded yet: an empty card of the same size, not tappable
      if (isPendingTile(item)) {
        return (
          <View style={cell}>
            <View style={column}>
              <View style={pendingTileStyle} />
              <View className='mt-1.5 flex flex-col'>
                <Text variant='cardTitle'> </Text>
                <Text variant='meta'> </Text>
              </View>
            </View>
          </View>
        );
      }
      return (
        <TouchableItemRouter style={cell} item={item}>
          <View style={column}>
            <ItemPoster item={item} width={posterWidth} />
            <ItemCardText item={item} />
          </View>
        </TouchableItemRouter>
      );
    },
    [isPortrait, nrOfCols, posterWidth, pendingTileStyle],
  );

  // Phone grid: a cell is keyed by its place in the whole list, so a tile and
  // the title that replaces it are the same cell and the grid holds its place
  // when a page arrives (as it already does when an earlier page loads). The
  // ranked lists are not paged and keep their ids.
  const gridKeyExtractor = useCallback(
    (item: BaseItemDto, index: number) =>
      ranked ? item.Id || String(index) : String(ahead.firstIndex + index),
    [ranked, ahead.firstIndex],
  );
  const gridItemType = useCallback(
    (item: BaseItemDto) => (isPendingTile(item) ? "pending" : "title"),
    [],
  );

  const handleSortByChange = useCallback(
    (value: SortByOption[]) => {
      setSortBy(value);
      // Choosing a sort leaves the quick lists, as on the TV
      setQuickList("NEW");
    },
    [setSortBy],
  );

  const handleQuickListChange = useCallback((list: QuickList) => {
    setQuickList((current) => (current === list ? "NEW" : list));
  }, []);

  const handleOpenPicker = useCallback(() => {
    enablePostPageNow();
    setPickerOpen(true);
  }, [enablePostPageNow]);
  const handleClosePicker = useCallback(() => setPickerOpen(false), []);
  const handleRetryAlphabet = useCallback(
    () => void refetchAlphabet(),
    [refetchAlphabet],
  );
  const handleFilterBarTouchCapture = useCallback(() => {
    enablePostPageNow();
    return false;
  }, [enablePostPageNow]);

  const handleHeaderLayout = useCallback(
    (event: LayoutChangeEvent) => {
      headerHeightRef.current = event.nativeEvent.layout.height;
      updateRailTop(
        Math.max(0, headerHeightRef.current - scrollOffsetRef.current) + 8,
      );
    },
    [updateRailTop],
  );

  const renderStringLabel = useCallback((item: string) => item.toString(), []);
  const renderSortByLabel = useCallback(
    (item: SortByOption) =>
      isStreaming && item === SortByOption.PremiereDate
        ? t("library.filters.release_date")
        : sortOptions.find((i) => i.key === item)?.value || "",
    [isStreaming, t],
  );
  const renderSortOrderLabel = useCallback(
    (item: SortOrderOption) =>
      isStreaming && sortBy[0] !== SortByOption.SortName
        ? t(
            item === SortOrderOption.Descending
              ? "library.filters.newest_first"
              : "library.filters.oldest_first",
          )
        : sortOrderOptions.find((i) => i.key === item)?.value || "",
    [isStreaming, sortBy, t],
  );

  const filterBar = useMemo(
    () => (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps='handled'
        contentContainerStyle={FILTER_BAR_CONTENT_STYLE}
        onStartShouldSetResponderCapture={
          postPageReady ? undefined : handleFilterBarTouchCapture
        }
      >
        {showAlphabet ? (
          <Chip label='A–Z' accent={accent} onPress={handleOpenPicker} />
        ) : null}
        {!isStreaming && hasActiveFilters ? (
          <Chip
            label={t("library.filters.reset")}
            icon={RESET_ICON}
            onPress={resetCollectionFilters}
          />
        ) : null}
        {!isStreaming ? (
          <FilterButton
            id={collectionId}
            queryKey='genreFilter'
            options={availableFilters?.Genres ?? EMPTY_STRINGS}
            set={setSelectedGenres}
            values={selectedGenres}
            title={t("library.filters.genres")}
            renderItemLabel={renderStringLabel}
          />
        ) : null}
        {!isStreaming ? (
          <FilterButton
            id={collectionId}
            queryKey='yearFilter'
            options={availableFilters?.Years ?? EMPTY_STRINGS}
            set={setSelectedYears}
            values={selectedYears}
            title={t("library.filters.years")}
            renderItemLabel={renderStringLabel}
          />
        ) : null}
        {!isStreaming ? (
          <FilterButton
            id={collectionId}
            queryKey='tagsFilter'
            options={availableFilters?.Tags ?? EMPTY_STRINGS}
            set={setSelectedTags}
            values={selectedTags}
            title={t("library.filters.tags")}
            renderItemLabel={renderStringLabel}
          />
        ) : null}
        <FilterButton
          id={collectionId}
          queryKey='sortBy'
          options={isStreaming ? STREAMING_SORT_BY_KEYS : ALL_SORT_BY_KEYS}
          set={handleSortByChange}
          values={sortBy}
          title={t("library.filters.sort_by")}
          renderItemLabel={renderSortByLabel}
        />
        <FilterButton
          id={collectionId}
          queryKey='sortOrder'
          options={SORT_ORDER_KEYS}
          set={setSortOrder}
          values={sortOrder}
          title={t("library.filters.sort_order")}
          renderItemLabel={renderSortOrderLabel}
        />
      </ScrollView>
    ),
    [
      postPageReady,
      handleFilterBarTouchCapture,
      collectionId,
      availableFilters,
      hasActiveFilters,
      resetCollectionFilters,
      selectedGenres,
      selectedYears,
      selectedTags,
      sortBy,
      handleSortByChange,
      sortOrder,
      setSortOrder,
      isStreaming,
      showAlphabet,
      accent,
      handleOpenPicker,
      renderStringLabel,
      renderSortByLabel,
      renderSortOrderLabel,
      t,
    ],
  );

  const listHeaderComponent = useMemo(
    () => (
      <View onLayout={handleHeaderLayout}>
        {/* The logo header only for services with a bundled wordmark */}
        {isStreaming && service?.wordmark && service.brand && collection ? (
          <StreamingServiceHeader
            collection={collection}
            wordmark={service.wordmark}
            brand={service.brand}
          />
        ) : null}
        <TypeButtonRow
          value={mediaType}
          onChange={setMediaType}
          onRandom={openRandom}
          randomBusy={randomBusy}
        />
        {/* Ranked lists only for services the server keeps JustWatch
            lists for; any other streaming collection stays on NEW */}
        {isStreaming && listCode ? (
          <QuickListRow
            value={quickList}
            accent={accent}
            // Tapping the selected list again goes back to NEW
            onChange={handleQuickListChange}
          />
        ) : null}
        {filterBar}
      </View>
    ),
    [
      handleHeaderLayout,
      isStreaming,
      service?.wordmark,
      service?.brand,
      collection,
      mediaType,
      openRandom,
      randomBusy,
      listCode,
      quickList,
      accent,
      handleQuickListChange,
      filterBar,
    ],
  );

  const handleScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = nativeEvent.contentOffset.y;
      const movingUp = offset < scrollOffsetRef.current;
      scrollOffsetRef.current = offset;
      updateRailTop(Math.max(0, headerHeightRef.current - offset) + 8);
      if (
        movingUp &&
        offset < 160 &&
        hasPreviousPage &&
        !isFetching &&
        !pendingJumpRef.current
      ) {
        void fetchPreviousPage({ cancelRefetch: false });
      }
    },
    [updateRailTop, hasPreviousPage, isFetching, fetchPreviousPage],
  );

  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [hasNextPage, isFetching, fetchNextPage]);

  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: 24,
      paddingRight: nameSorted ? ALPHABET_RAIL_WIDTH : 0,
    }),
    [nameSorted],
  );

  if (collectionError && !collection) {
    return (
      <View style={ERROR_CONTAINER_STYLE}>
        <Text>{t("home.section_failed")}</Text>
        <Button
          variant='border'
          loading={fetchingCollection || isFetching}
          onPress={() => {
            if (collectionError) void refetchCollection();
            else void refetch();
          }}
        >
          {t("home.retry")}
        </Button>
      </View>
    );
  }

  if (isCollectionLoading) {
    return (
      <View className='w-full h-full flex items-center justify-center'>
        <Loader />
      </View>
    );
  }

  if (!collection) return null;

  return (
    <View style={FLEX_ONE_STYLE}>
      <FlashList
        // Keep the FlashList mounted across quick-list / filter switches (no
        // `key` remount tearing down StreamingServiceHeader SVG + cells).
        // Disable MVCP only at offset 0 (no prepended pages) so POPULAR -> TRENDING
        // stays pinned at top while A-Z jump upward pagination keeps its anchor.
        maintainVisibleContentPosition={
          jumpStart > 0 || hasPreviousPage ? undefined : COLLECTION_MVCP
        }
        ref={flashListRef}
        ListEmptyComponent={
          itemsFailed ? (
            <View style={LIST_FAILED_STYLE}>
              <Text>{t("home.section_failed")}</Text>
              <Button
                variant='border'
                loading={fetchingCollection || isFetching}
                onPress={() => {
                  if (collectionError) void refetchCollection();
                  void refetch();
                }}
              >
                {t("home.retry")}
              </Button>
            </View>
          ) : itemsPending || (ranked && rankedFetching) ? (
            <View style={LIST_PENDING_STYLE}>
              <Loader />
            </View>
          ) : (
            <View className='flex flex-col items-center justify-center h-full'>
              <Text className='font-bold text-xl text-neutral-500'>
                {t("search.no_results")}
              </Text>
            </View>
          )
        }
        contentInsetAdjustmentBehavior='automatic'
        data={listData}
        getItemType={gridItemType}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        renderItem={renderItem}
        keyExtractor={gridKeyExtractor}
        numColumns={nrOfCols}
        onLoad={scrollToPendingLetter}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        onScroll={handleScroll}
        scrollEventThrottle={64}
        showsVerticalScrollIndicator={!showAlphabet}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        ListHeaderComponent={listHeaderComponent}
        contentContainerStyle={contentContainerStyle}
        ItemSeparatorComponent={GridItemSeparator}
      />
      {showAlphabet && (
        <AlphabetRailOverlay
          railTopRef={railTopRef}
          railTopListenerRef={railTopListenerRef}
          accent={accent ?? NeonBoard.volt}
          activeLetter={activeLetter}
          availableLetters={availableLetters}
          descending={sortOrder[0] === SortOrderOption.Descending}
          loading={isAlphabetFetching && !alphabet}
          failed={alphabetError}
          pickerOpen={pickerOpen}
          onOpen={handleOpenPicker}
          onClose={handleClosePicker}
          onRetry={handleRetryAlphabet}
          onSelect={jumpToLetter}
        />
      )}
    </View>
  );
};

const TVCollectionPage: React.FC<{ collectionId: string }> = ({
  collectionId,
}) => {
  const {
    TVFilterButton,
    TVPosterCard,
    useScaledTVPosterSizes,
    useTVItemActionModal,
    useTVOptionModal,
    ScreenOrientation,
  } = tvCollectionModules!;
  const posterSizes = useScaledTVPosterSizes();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const navigation = useNavigation();
  const router = useRouter();
  const { showOptions } = useTVOptionModal();
  const { showItemActions } = useTVItemActionModal();
  const { width: screenWidth } = useWindowDimensions();
  const [orientation] = useState(ScreenOrientation.Orientation.PORTRAIT_UP);

  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [selectedYears, setSelectedYears] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [mediaType, setMediaType] = useState<StreamingMediaType>("All");
  const [sortBy, setSortBy] = useState<SortByOption[]>([
    SortByOption.PremiereDate,
  ]);
  const [sortOrder, setSortOrder] = useState<SortOrderOption[]>([
    SortOrderOption.Ascending,
  ]);

  const {
    data: collection,
    isLoading: collectionLoading,
    isError: collectionError,
    isFetching: fetchingCollection,
    refetch: refetchCollection,
  } = useQuery({
    queryKey: ["collection", api?.basePath, user?.Id, collectionId],
    queryFn: async ({ signal }) => {
      if (!api) return null;
      const response = await getUserLibraryApi(api).getItem(
        {
          itemId: collectionId,
          userId: user?.Id,
        },
        { signal },
      );
      return response.data;
    },
    enabled: !!api && !!user?.Id && !!collectionId,
    staleTime: 60_000,
  });

  // TV Filter queries
  const { data: tvGenreOptions } = useQuery({
    queryKey: ["filters", "Genres", "tvGenreFilter", collectionId],
    queryFn: async () => {
      if (!api) return [];
      const response = await getFilterApi(api).getQueryFiltersLegacy({
        userId: user?.Id,
        parentId: collectionId,
      });
      return response.data.Genres || [];
    },
    enabled: !!api && !!user?.Id && !!collectionId,
  });

  const { data: tvYearOptions } = useQuery({
    queryKey: ["filters", "Years", "tvYearFilter", collectionId],
    queryFn: async () => {
      if (!api) return [];
      const response = await getFilterApi(api).getQueryFiltersLegacy({
        userId: user?.Id,
        parentId: collectionId,
      });
      return response.data.Years || [];
    },
    enabled: !!api && !!user?.Id && !!collectionId,
  });

  const { data: tvTagOptions } = useQuery({
    queryKey: ["filters", "Tags", "tvTagFilter", collectionId],
    queryFn: async () => {
      if (!api) return [];
      const response = await getFilterApi(api).getQueryFiltersLegacy({
        userId: user?.Id,
        parentId: collectionId,
      });
      return response.data.Tags || [];
    },
    enabled: !!api && !!user?.Id && !!collectionId,
  });

  const { defaultSortBy, defaultSortOrder } = resolveCollectionDefaults(
    collection,
    true,
  );
  useSetPageAccent(NeonBoard.collections, !!collection);

  const [filterScope, setFilterScope] = useState<string | null>(null);
  useEffect(() => {
    if (!collection || filterScope === collectionId) return;
    setSelectedGenres([]);
    setSelectedYears([]);
    setSelectedTags([]);
    setMediaType("All");
    setSortBy([defaultSortBy]);
    setSortOrder([defaultSortOrder]);
    setFilterScope(collectionId);
  }, [collectionId, collection, defaultSortBy, defaultSortOrder, filterScope]);

  const lastTitleRef = useRef("");
  useEffect(() => {
    const nextTitle = collection?.Name || "";
    if (lastTitleRef.current === nextTitle) return;
    lastTitleRef.current = nextTitle;
    navigation.setOptions({ title: nextTitle });
  }, [navigation, collection?.Name]);

  const hasActiveFilters =
    selectedGenres.length > 0 ||
    selectedYears.length > 0 ||
    selectedTags.length > 0 ||
    mediaType !== "All" ||
    sortBy[0] !== defaultSortBy ||
    sortOrder[0] !== defaultSortOrder;
  const resetAllFilters = useCallback(() => {
    setSelectedGenres([]);
    setSelectedYears([]);
    setSelectedTags([]);
    setMediaType("All");
    setSortBy([defaultSortBy]);
    setSortOrder([defaultSortOrder]);
  }, [defaultSortBy, defaultSortOrder]);

  const pageSize = 36;
  const nrOfCols = useMemo(() => {
    const itemWidth = posterSizes.poster + TV_ITEM_GAP;
    return Math.max(
      1,
      Math.floor((screenWidth - TV_SCALE_PADDING * 2) / itemWidth),
    );
  }, [screenWidth, posterSizes.poster]);

  const fetchItems = useCallback(
    async ({
      pageParam,
      signal,
    }: {
      pageParam: number;
      signal: AbortSignal;
    }): Promise<BaseItemDtoQueryResult | null> => {
      if (!api || !user?.Id || !collection) return null;
      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          parentId: collectionId,
          limit: pageSize,
          startIndex: pageParam,
          sortBy: [sortBy[0]],
          sortOrder: [sortOrder[0]],
          fields: ["PrimaryImageAspectRatio"],
          enableImageTypes: ["Primary", "Backdrop"],
          imageTypeLimit: 1,
          recursive: false,
          genres: selectedGenres,
          tags: selectedTags,
          years: selectedYears.map((year) => Number.parseInt(year, 10)),
          includeItemTypes: collectionTypes(mediaType),
        },
        { signal },
      );
      return response.data || null;
    },
    [
      api,
      user?.Id,
      collection,
      collectionId,
      selectedGenres,
      selectedYears,
      selectedTags,
      sortBy,
      sortOrder,
      mediaType,
    ],
  );

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isLoading,
    isFetching,
    refetch,
    isError: itemsError,
  } = useInfiniteQuery({
    queryKey: [
      "collection-items",
      api?.basePath,
      user?.Id,
      collectionId,
      false,
      mediaType,
      selectedGenres,
      selectedYears,
      selectedTags,
      sortBy,
      sortOrder,
      0,
    ],
    queryFn: fetchItems,
    getNextPageParam: (lastPage, _pages, lastPageParam) =>
      getNextLibraryPage(lastPage, lastPageParam),
    initialPageParam: 0,
    staleTime: Freshness.catalog,
    enabled:
      !!api && !!user?.Id && !!collection && filterScope === collectionId,
  });

  const collectionKeys = useMemo(
    () => [["collection-items", api?.basePath, user?.Id, collectionId]],
    [api?.basePath, user?.Id, collectionId],
  );
  useRefreshLibraryOnFocus(collectionKeys, Freshness.catalog);

  const flatData = useMemo(
    () =>
      (data?.pages.flatMap((p) => p?.Items).filter(Boolean) as BaseItemDto[]) ||
      [],
    [data],
  );

  const renderTVItem = useCallback(
    ({ item }: { item: BaseItemDto }) => {
      const handlePress = () => {
        const navTarget = getItemNavigation(item, "(home)");
        router.push(navTarget as any);
      };

      return (
        <View
          style={{
            marginRight: TV_ITEM_GAP,
            marginBottom: TV_ITEM_GAP,
          }}
        >
          <TVPosterCard
            item={item}
            orientation='vertical'
            onPress={handlePress}
            onLongPress={() => showItemActions(item)}
            width={posterSizes.poster}
          />
        </View>
      );
    },
    [router, showItemActions, posterSizes.poster],
  );

  const keyExtractor = useCallback((item: BaseItemDto) => item.Id || "", []);

  // TV Filter options - with "All" option for clearable filters
  const tvGenreFilterOptions = useMemo(
    (): TVOptionItem<string>[] => [
      {
        label: t("library.filters.all"),
        value: "__all__",
        selected: selectedGenres.length === 0,
      },
      ...(tvGenreOptions || []).map((genre) => ({
        label: genre,
        value: genre,
        selected: selectedGenres.includes(genre),
      })),
    ],
    [tvGenreOptions, selectedGenres, t],
  );

  const tvYearFilterOptions = useMemo(
    (): TVOptionItem<string>[] => [
      {
        label: t("library.filters.all"),
        value: "__all__",
        selected: selectedYears.length === 0,
      },
      ...(tvYearOptions || []).map((year) => ({
        label: String(year),
        value: String(year),
        selected: selectedYears.includes(String(year)),
      })),
    ],
    [tvYearOptions, selectedYears, t],
  );

  const tvTagFilterOptions = useMemo(
    (): TVOptionItem<string>[] => [
      {
        label: t("library.filters.all"),
        value: "__all__",
        selected: selectedTags.length === 0,
      },
      ...(tvTagOptions || []).map((tag) => ({
        label: tag,
        value: tag,
        selected: selectedTags.includes(tag),
      })),
    ],
    [tvTagOptions, selectedTags, t],
  );

  const tvSortByOptions = useMemo(
    (): TVOptionItem<SortByOption>[] =>
      sortOptions.map((option) => ({
        label: option.value,
        value: option.key,
        selected: sortBy[0] === option.key,
      })),
    [sortBy],
  );

  const tvSortOrderOptions = useMemo(
    (): TVOptionItem<SortOrderOption>[] =>
      sortOrderOptions.map((option) => ({
        label: option.value,
        value: option.key,
        selected: sortOrder[0] === option.key,
      })),
    [sortOrder],
  );

  // TV Filter handlers using navigation-based modal
  const handleShowGenreFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.genres"),
      options: tvGenreFilterOptions,
      onSelect: (value: string) => {
        if (value === "__all__") {
          setSelectedGenres([]);
        } else if (selectedGenres.includes(value)) {
          setSelectedGenres(selectedGenres.filter((g) => g !== value));
        } else {
          setSelectedGenres([...selectedGenres, value]);
        }
      },
    });
  }, [showOptions, t, tvGenreFilterOptions, selectedGenres]);

  const handleShowYearFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.years"),
      options: tvYearFilterOptions,
      onSelect: (value: string) => {
        if (value === "__all__") {
          setSelectedYears([]);
        } else if (selectedYears.includes(value)) {
          setSelectedYears(selectedYears.filter((y) => y !== value));
        } else {
          setSelectedYears([...selectedYears, value]);
        }
      },
    });
  }, [showOptions, t, tvYearFilterOptions, selectedYears]);

  const handleShowTagFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.tags"),
      options: tvTagFilterOptions,
      onSelect: (value: string) => {
        if (value === "__all__") {
          setSelectedTags([]);
        } else if (selectedTags.includes(value)) {
          setSelectedTags(selectedTags.filter((tag) => tag !== value));
        } else {
          setSelectedTags([...selectedTags, value]);
        }
      },
    });
  }, [showOptions, t, tvTagFilterOptions, selectedTags]);

  const handleShowSortByFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.sort_by"),
      options: tvSortByOptions,
      onSelect: (value: SortByOption) => {
        setSortBy([value]);
      },
    });
  }, [showOptions, t, tvSortByOptions]);

  const handleShowSortOrderFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.sort_order"),
      options: tvSortOrderOptions,
      onSelect: (value: SortOrderOption) => {
        setSortOrder([value]);
      },
    });
  }, [showOptions, t, tvSortOrderOptions]);

  const itemsFailed = itemsError && flatData.length === 0;
  if (collectionError || itemsFailed) {
    return (
      <View style={ERROR_CONTAINER_STYLE}>
        <Text>{t("home.section_failed")}</Text>
        <Button
          variant='border'
          loading={fetchingCollection || isFetching}
          onPress={() => {
            if (collectionError) void refetchCollection();
            else void refetch();
          }}
        >
          {t("home.retry")}
        </Button>
      </View>
    );
  }

  if ((collectionLoading && !collection) || isLoading) {
    return (
      <View className='w-full h-full flex items-center justify-center'>
        <Loader />
      </View>
    );
  }

  if (!collection) return null;

  return (
    <View style={FLEX_ONE_STYLE}>
      {/* Filter bar */}
      <View
        style={{
          flexDirection: "row",
          flexWrap: "nowrap",
          marginTop: insets.top + 100,
          paddingBottom: 8,
          paddingHorizontal: TV_SCALE_PADDING,
          gap: 12,
        }}
      >
        {hasActiveFilters && (
          <TVFilterButton
            label=''
            value={t("library.filters.reset")}
            onPress={resetAllFilters}
            hasActiveFilter
          />
        )}
        <TVFilterButton
          label={t("library.filters.genres")}
          value={
            selectedGenres.length > 0
              ? `${selectedGenres.length} selected`
              : t("library.filters.all")
          }
          onPress={handleShowGenreFilter}
          hasTVPreferredFocus={!hasActiveFilters}
          hasActiveFilter={selectedGenres.length > 0}
        />
        <TVFilterButton
          label={t("library.filters.years")}
          value={
            selectedYears.length > 0
              ? `${selectedYears.length} selected`
              : t("library.filters.all")
          }
          onPress={handleShowYearFilter}
          hasActiveFilter={selectedYears.length > 0}
        />
        <TVFilterButton
          label={t("library.filters.tags")}
          value={
            selectedTags.length > 0
              ? `${selectedTags.length} selected`
              : t("library.filters.all")
          }
          onPress={handleShowTagFilter}
          hasActiveFilter={selectedTags.length > 0}
        />
        <TVFilterButton
          label={t("library.filters.sort_by")}
          value={sortOptions.find((o) => o.key === sortBy[0])?.value || ""}
          onPress={handleShowSortByFilter}
        />
        <TVFilterButton
          label={t("library.filters.sort_order")}
          value={
            sortOrderOptions.find((o) => o.key === sortOrder[0])?.value || ""
          }
          onPress={handleShowSortOrderFilter}
        />
      </View>

      {/* Grid */}
      <FlatList
        key={`${orientation}-${nrOfCols}`}
        ListEmptyComponent={
          <View className='flex flex-col items-center justify-center h-full'>
            <Text className='font-bold text-xl text-neutral-500'>
              {t("search.no_results")}
            </Text>
          </View>
        }
        contentInsetAdjustmentBehavior='automatic'
        data={flatData}
        renderItem={renderTVItem}
        extraData={[orientation, nrOfCols]}
        keyExtractor={keyExtractor}
        numColumns={nrOfCols}
        removeClippedSubviews={false}
        onEndReached={() => {
          if (hasNextPage && !isFetching) {
            void fetchNextPage({ cancelRefetch: false });
          }
        }}
        onEndReachedThreshold={1}
        contentContainerStyle={{
          paddingBottom: 24,
          paddingLeft: TV_SCALE_PADDING,
          paddingRight: TV_SCALE_PADDING,
          paddingTop: 20,
        }}
        ItemSeparatorComponent={GridItemSeparator}
      />
    </View>
  );
};

const page: React.FC = () => {
  const { collectionId } = useLocalSearchParams<{ collectionId: string }>();
  if (Platform.isTV) {
    return <TVCollectionPage collectionId={collectionId} />;
  }
  return <MobileCollectionPage collectionId={collectionId} />;
};

export default page;
