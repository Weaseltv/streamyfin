import { Ionicons } from "@expo/vector-icons";
import type { ItemsApiGetItemsRequest } from "@jellyfin/sdk/lib/generated-client/api/items-api";
import {
  type BaseItemDto,
  type BaseItemDtoQueryResult,
  ItemFields,
  type ItemFilter,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  getFilterApi,
  getItemsApi,
  getUserLibraryApi,
} from "@jellyfin/sdk/lib/utils/api";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  onlineManager,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useFocusEffect,
  useLocalSearchParams,
  useNavigation,
} from "expo-router";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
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
  BackHandler,
  InteractionManager,
  Keyboard,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
  type ViewToken,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Chip } from "@/components/common/Chip";
import { LoadingLine } from "@/components/common/LoadingLine";
import { NeonListMenu } from "@/components/common/NeonMenuSheet";
import { PageHead } from "@/components/common/PageHead";
import { Image } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import {
  getItemNavigation,
  TouchableItemRouter,
} from "@/components/common/TouchableItemRouter";
import { FilterButton } from "@/components/filters/FilterButton";
import { ResetFiltersButton } from "@/components/filters/ResetFiltersButton";
import { ItemCardText } from "@/components/ItemCardText";
import { Loader } from "@/components/Loader";
import { LibraryAlphabetPicker } from "@/components/library/LibraryAlphabetPicker";
import {
  LibraryRecommended,
  type LibraryView,
  LibraryViewToggle,
} from "@/components/library/LibraryRecommended";
import { ItemPoster } from "@/components/posters/ItemPoster";
import { SearchField } from "@/components/search/SearchField";
import { libraryAccent, NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import { useAvailableItemFilters } from "@/hooks/useAvailableItemFilters";
import { useFilterReset } from "@/hooks/useFilterReset";
import { useOrientation } from "@/hooks/useOrientation";
import { useGlobalModalActions } from "@/providers/GlobalModalProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  FilterByOption,
  FilterByPreferenceAtom,
  filterByAtom,
  genreFilterAtom,
  genrePreferenceAtom,
  getFilterByPreference,
  getMultiFilterPreference,
  getSortByPreference,
  getSortOrderPreference,
  SortByOption,
  SortOrderOption,
  sortByAtom,
  sortByPreferenceAtom,
  sortOptions,
  sortOrderAtom,
  sortOrderOptions,
  sortOrderPreferenceAtom,
  tagPreferenceAtom,
  tagsFilterAtom,
  useFilterOptions,
  yearFilterAtom,
  yearPreferenceAtom,
} from "@/utils/atoms/filters";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import type { TVOptionItem } from "@/utils/atoms/tvOptionModal";
import {
  groupTag,
  inGroupOrder,
  orderedGroups,
} from "@/utils/collectionGroups";
import { getPrimaryImageUrl } from "@/utils/jellyfin/image/getPrimaryImageUrl";
import {
  ALPHABET_RAIL_WIDTH,
  getLibraryLetter,
  getNextLibraryPage,
  getPreviousLibraryPage,
  loadLibraryAlphabet,
} from "@/utils/libraryAlphabet";
import {
  findLibraryStandIn,
  libraryGridItemType,
} from "@/utils/libraryStandIn";
import { storage } from "@/utils/mmkv";
import { markNavTap, useNavTimingStage } from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { FAVORITES_PREFIX } from "@/utils/query/favorites";
import { libraryCountQueryOptions } from "@/utils/query/libraryCount";
import {
  allCollectionsQueryOptions,
  buildLibraryGridRequest,
  COLLECTIONS_STALE_MS,
  deduplicatedSortBy,
  isRecommendedLibrary,
  isUnfilteredLibraryGrid,
  LIBRARY_GRID_GAP,
  libraryGridColumns,
  libraryGridPageSize,
  libraryGridQueryOptions,
  resolveInitialMobileFilters,
} from "@/utils/query/libraryQueries";
import { userViewsQuery } from "@/utils/query/userViews";
import { loadRandomItem } from "@/utils/randomItem";
import { holdTappedCard } from "@/utils/tappedCard";

type LibraryRouteParams = {
  libraryId: string;
  sortBy?: string;
  sortOrder?: string;
  filterBy?: string;
  fromSeeAll?: string;
};

const tvModules = Platform.isTV
  ? {
      TVFilterButton: (
        require("@/components/tv/TVFilterButton") as typeof import("@/components/tv/TVFilterButton")
      ).TVFilterButton,
      TVFocusablePoster: (
        require("@/components/tv/TVFocusablePoster") as typeof import("@/components/tv/TVFocusablePoster")
      ).TVFocusablePoster,
      TVPosterCard: (
        require("@/components/tv/TVPosterCard") as typeof import("@/components/tv/TVPosterCard")
      ).TVPosterCard,
      useScaledTVPosterSizes: (
        require("@/constants/TVPosterSizes") as typeof import("@/constants/TVPosterSizes")
      ).useScaledTVPosterSizes,
      useScaledTVTypography: (
        require("@/constants/TVTypography") as typeof import("@/constants/TVTypography")
      ).useScaledTVTypography,
      useTVItemActionModal: (
        require("@/hooks/useTVItemActionModal") as typeof import("@/hooks/useTVItemActionModal")
      ).useTVItemActionModal,
      useTVOptionModal: (
        require("@/hooks/useTVOptionModal") as typeof import("@/hooks/useTVOptionModal")
      ).useTVOptionModal,
    }
  : null;

const EMPTY_STRINGS: string[] = [];
const CELL_START_STYLE = {
  width: "100%",
  marginBottom: 6,
  alignItems: "flex-start",
} as const;
const CELL_CENTER_STYLE = {
  width: "100%",
  marginBottom: 6,
  alignItems: "center",
} as const;
const CELL_END_STYLE = {
  width: "100%",
  marginBottom: 6,
  alignItems: "flex-end",
} as const;
const RANDOM_ICON = (
  <Ionicons name='dice-outline' size={14} color={NeonBoard.text} />
);

type SearchDraft = { libraryId: string; text: string };

/**
 * Isolated library search field so per-keystroke input updates never rebuild
 * `listHeader` or re-render the library grid.
 */
const LibrarySearchField = memo(function LibrarySearchField({
  libraryId,
  placeholder,
  accent,
  draftRef,
  onSearchTermChange,
}: {
  libraryId: string;
  placeholder: string;
  accent: string;
  /**
   * What is typed, kept outside: the list that holds this field is rebuilt
   * when a Collections group is picked, and the search must survive that.
   */
  draftRef: { current: SearchDraft };
  onSearchTermChange: (term: string) => void;
}) {
  const [query, setQueryState] = useState(() =>
    draftRef.current.libraryId === libraryId ? draftRef.current.text : "",
  );
  const setQuery = useCallback(
    (text: string) => {
      draftRef.current = { libraryId, text };
      setQueryState(text);
    },
    [draftRef, libraryId],
  );
  const prevLibraryIdRef = useRef(libraryId);

  useEffect(() => {
    if (prevLibraryIdRef.current === libraryId) return;
    prevLibraryIdRef.current = libraryId;
    setQuery("");
    onSearchTermChange("");
  }, [libraryId, onSearchTermChange, setQuery]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      onSearchTermChange("");
      return;
    }
    const handle = setTimeout(() => onSearchTermChange(trimmed), 300);
    return () => clearTimeout(handle);
  }, [query, onSearchTermChange]);

  const handleSubmit = useCallback(() => {
    onSearchTermChange(query.trim());
  }, [query, onSearchTermChange]);

  return (
    <SearchField
      value={query}
      onChangeText={setQuery}
      onSubmitEditing={handleSubmit}
      placeholder={placeholder}
      accent={accent}
    />
  );
});

const GRID_GAP = LIBRARY_GRID_GAP;
const SEPARATOR_STYLE = { width: GRID_GAP, height: GRID_GAP } as const;
const GridSeparator = () => <View style={SEPARATOR_STYLE} />;

const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage } as const;
const LOADER_WRAP_STYLE = {
  alignItems: "center",
  paddingVertical: 48,
} as const;
const EMPTY_WRAP_STYLE = {
  alignItems: "center",
  justifyContent: "center",
  paddingVertical: 48,
} as const;
const RETRY_STYLE = { padding: 16 } as const;
const SORT_BUTTON_STYLE = {
  minHeight: 44,
  paddingLeft: 12,
  justifyContent: "center",
} as const;
const FILTER_BAR_CONTENT_STYLE = {
  display: "flex",
  paddingHorizontal: Sizes.gutter,
  paddingVertical: 12,
  flexDirection: "row",
  gap: 8,
} as const;
const GROUPS_ROW_STYLE = {
  flexDirection: "row",
  gap: 8,
  paddingHorizontal: Sizes.gutter,
  paddingBottom: 12,
} as const;

const SORT_BY_KEYS: SortByOption[] = sortOptions.map((s) => s.key);
const SORT_ORDER_KEYS: SortOrderOption[] = sortOrderOptions.map((s) => s.key);

const TV_ITEM_GAP = 20;
const TV_HORIZONTAL_PADDING = 60;
const _TV_SCALE_PADDING = 20;
const TV_PLAYLIST_SQUARE_SIZE = 180;

function readSavedPreferenceMap<T>(key: string): Record<string, T> {
  const raw = storage.getString(key);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, T>)
      : {};
  } catch {
    return {};
  }
}

function savePreferenceEntry<T>(
  storageKey: string,
  setAtomValue: (next: Record<string, T>) => void,
  libraryId: string,
  value: T | undefined,
) {
  const next = readSavedPreferenceMap<T>(storageKey);
  if (value === undefined) {
    delete next[libraryId];
  } else {
    next[libraryId] = value;
  }
  setAtomValue(next);
}

/**
 * Isolated alphabet rail overlay so vertical scroll events never trigger
 * full-page re-renders of the library grid.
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

const MobileLibraryPage: React.FC<{ searchParams: LibraryRouteParams }> = ({
  searchParams,
}) => {
  const { libraryId } = searchParams;

  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const router = useRouter();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const { showModal, hideModal } = useGlobalModalActions();

  // Write-only setters keep MMKV & Jotai preference atoms in sync without
  // subscribing the screen to unrelated library preference updates.
  const setSortByPreference = useSetAtom(sortByPreferenceAtom);
  const setOrderByPreference = useSetAtom(sortOrderPreferenceAtom);
  const setFilterByPreference = useSetAtom(FilterByPreferenceAtom);
  const setGenrePreference = useSetAtom(genrePreferenceAtom);
  const setYearPreference = useSetAtom(yearPreferenceAtom);
  const setTagPreference = useSetAtom(tagPreferenceAtom);

  // Synchronous local per-screen filter state (URL param > MMKV > default):
  // eliminates `filtersReady` Render-1 block and cross-library atom clobbering.
  const initialFilters = useMemo(
    () => resolveInitialMobileFilters(searchParams, storage),
    // Only computed once for lazy state initialization; updates handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [selectedGenres, setSelectedGenres] = useState<string[]>(
    () => initialFilters.selectedGenres,
  );
  const [selectedYears, setSelectedYears] = useState<string[]>(
    () => initialFilters.selectedYears,
  );
  const [selectedTags, setSelectedTags] = useState<string[]>(
    () => initialFilters.selectedTags,
  );
  const [sortBy, setSortByState] = useState<SortByOption[]>(
    () => initialFilters.sortBy,
  );
  const [sortOrder, setSortOrderState] = useState<SortOrderOption[]>(
    () => initialFilters.sortOrder,
  );
  const [filterBy, setFilterByState] = useState<FilterByOption[]>(
    () => initialFilters.filterBy,
  );

  const initKey = `${libraryId}|${searchParams.sortBy ?? ""}|${
    searchParams.sortOrder ?? ""
  }|${searchParams.filterBy ?? ""}`;
  const prevInitKeyRef = useRef(initKey);
  useEffect(() => {
    if (prevInitKeyRef.current === initKey) return;
    prevInitKeyRef.current = initKey;
    const next = resolveInitialMobileFilters(searchParams, storage);
    setSelectedGenres(next.selectedGenres);
    setSelectedYears(next.selectedYears);
    setSelectedTags(next.selectedTags);
    setSortByState(next.sortBy);
    setSortOrderState(next.sortOrder);
    setFilterByState(next.filterBy);
  }, [
    initKey,
    libraryId,
    searchParams.sortBy,
    searchParams.sortOrder,
    searchParams.filterBy,
  ]);

  // Title search inside this library (phone). The controlled input lives inside
  // `LibrarySearchField` so typing never re-renders the grid or header; only
  // the debounced `searchTerm` reaches the grid query.
  const [searchTerm, setSearchTerm] = useState("");
  const searchDraftRef = useRef<SearchDraft>({ libraryId, text: "" });

  // Movies and TV Shows open on Recommended, as on the TV
  const [view, setView] = useState<LibraryView>("recommended");
  // The Collections library's group button; null is ALL
  const [group, setGroup] = useState<string | null>(null);
  const [randomBusy, setRandomBusy] = useState(false);
  const prevLibraryIdRef = useRef(libraryId);
  useEffect(() => {
    if (prevLibraryIdRef.current === libraryId) return;
    prevLibraryIdRef.current = libraryId;
    setView("recommended");
    setGroup(null);
  }, [libraryId]);

  const nameSorted = sortBy[0] === SortByOption.SortName;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [activeLetter, setActiveLetter] = useState<string>();

  // Track header height & scroll offset in refs so scrolling NEVER re-renders
  // the grid or header; only the isolated AlphabetRailOverlay updates.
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
  const pendingJumpRef = useRef<string | undefined>(undefined);

  // Key navigation by the complete result set. A new filter must never use an
  // offset from the previous library, search, sort, or column arrangement.
  const filterSignature = JSON.stringify([
    api?.basePath,
    user?.Id,
    libraryId,
    selectedGenres,
    selectedYears,
    selectedTags,
    sortBy,
    sortOrder,
    filterBy,
    searchTerm,
  ]);
  const [jump, setJump] = useState<{ signature: string; startIndex: number }>();
  const jumpStart =
    nameSorted && jump?.signature === filterSignature ? jump.startIndex : 0;

  const setSortBy = useCallback(
    (next: SortByOption[]) => {
      savePreferenceEntry(
        "sortByPreference",
        setSortByPreference,
        libraryId,
        next[0],
      );
      setSortByState(next);
    },
    [libraryId, setSortByPreference],
  );

  const setSortOrder = useCallback(
    (next: SortOrderOption[]) => {
      savePreferenceEntry(
        "sortOrderPreference",
        setOrderByPreference,
        libraryId,
        next[0],
      );
      setSortOrderState(next);
    },
    [libraryId, setOrderByPreference],
  );

  const setFilter = useCallback(
    (next: FilterByOption[]) => {
      savePreferenceEntry(
        "filterByPreference",
        setFilterByPreference,
        libraryId,
        next[0],
      );
      setFilterByState(next);
    },
    [libraryId, setFilterByPreference],
  );

  const setGenres = useCallback(
    (genres: string[]) => {
      savePreferenceEntry(
        "genrePreference",
        setGenrePreference,
        libraryId,
        genres,
      );
      setSelectedGenres(genres);
    },
    [libraryId, setGenrePreference],
  );

  const setYears = useCallback(
    (years: string[]) => {
      savePreferenceEntry(
        "yearPreference",
        setYearPreference,
        libraryId,
        years,
      );
      setSelectedYears(years);
    },
    [libraryId, setYearPreference],
  );

  const setTags = useCallback(
    (tags: string[]) => {
      savePreferenceEntry("tagPreference", setTagPreference, libraryId, tags);
      setSelectedTags(tags);
    },
    [libraryId, setTagPreference],
  );

  const hasActiveFilters =
    selectedGenres.length > 0 ||
    selectedYears.length > 0 ||
    selectedTags.length > 0 ||
    filterBy.length > 0 ||
    sortBy[0] !== SortByOption.SortName ||
    sortOrder[0] !== SortOrderOption.Ascending;

  const resetAllFilters = useCallback(() => {
    setSelectedGenres([]);
    setSelectedYears([]);
    setSelectedTags([]);
    setFilterByState([]);
    setSortByState([SortByOption.SortName]);
    setSortOrderState([SortOrderOption.Ascending]);
    savePreferenceEntry(
      "sortByPreference",
      setSortByPreference,
      libraryId,
      undefined,
    );
    savePreferenceEntry(
      "sortOrderPreference",
      setOrderByPreference,
      libraryId,
      undefined,
    );
    savePreferenceEntry(
      "filterByPreference",
      setFilterByPreference,
      libraryId,
      undefined,
    );
    savePreferenceEntry(
      "genrePreference",
      setGenrePreference,
      libraryId,
      undefined,
    );
    savePreferenceEntry(
      "yearPreference",
      setYearPreference,
      libraryId,
      undefined,
    );
    savePreferenceEntry(
      "tagPreference",
      setTagPreference,
      libraryId,
      undefined,
    );
  }, [
    libraryId,
    setSortByPreference,
    setOrderByPreference,
    setFilterByPreference,
    setGenrePreference,
    setYearPreference,
    setTagPreference,
  ]);

  // Synchronous column calculation from useWindowDimensions (no async
  // useOrientation UNKNOWN -> PORTRAIT_UP remount).
  const nrOfCols = useMemo(
    () => libraryGridColumns(screenWidth),
    [screenWidth],
  );

  // Whole rows keep prepended pages aligned, including tablets/landscape.
  const pageSize = useMemo(
    () => libraryGridPageSize(screenWidth, searchTerm.length > 0),
    [screenWidth, searchTerm],
  );

  // Read the library's entry from Home/Library tab's cached userViews first;
  // only call GET /Items/{libraryId} when not in userViews (e.g., Playlists
  // or deep links).
  const { data: listEntry } = useQuery({
    ...userViewsQuery(api, user?.Id),
    enabled: false,
    select: (views) => findLibraryStandIn(views, libraryId),
  });
  const { data: fullLibrary, isLoading: isFullLibraryLoading } = useQuery({
    queryKey: ["library", libraryId],
    queryFn: async ({ signal }) => {
      if (!api) return null;
      const response = await getUserLibraryApi(api).getItem(
        {
          itemId: libraryId,
          userId: user?.Id,
        },
        { signal },
      );
      return response.data;
    },
    enabled: !listEntry && !!api && !!user?.Id && !!libraryId,
    staleTime: Freshness.catalog,
  });
  const library = fullLibrary ?? listEntry;
  const isLibraryLoading = isFullLibraryLoading && !library;
  const libraryKnown = !!library;
  const collectionType = library?.CollectionType;

  const accent = libraryAccent(library?.CollectionType, library?.Name);
  useSetPageAccent(library ? accent : undefined);

  // Movies and TV Shows (not Stand Up Comedy or Sports) have a Recommended view
  const mainLibrary = isRecommendedLibrary(library);
  const inRecommendedMode = mainLibrary && view === "recommended";
  const collectionsLibrary = library?.CollectionType === "boxsets";

  // ALL by name in the Collections library lists every collection group by
  // group, worked out here, as on the TV; other sorts and filters page from
  // the server.
  const groupedCollections =
    collectionsLibrary &&
    nameSorted &&
    !searchTerm &&
    selectedGenres.length === 0 &&
    selectedYears.length === 0 &&
    filterBy.length === 0;

  // The gutter the A–Z rail needs, kept whenever the rail can show so the
  // posters don't resize when it appears. The grouped Collections list never
  // shows it, so it gets the full width (owner, 2026-10-17: an empty strip ran
  // down the right of Collections).
  const railGutter =
    nameSorted && !groupedCollections ? ALPHABET_RAIL_WIDTH : 0;
  const cardWidth = useMemo(
    () =>
      Math.floor(
        (screenWidth -
          insets.left -
          insets.right -
          Sizes.gutter * 2 -
          railGutter -
          GRID_GAP * (nrOfCols - 1)) /
          nrOfCols,
      ),
    [screenWidth, nrOfCols, insets.left, insets.right, railGutter],
  );

  const isUnfiltered = isUnfilteredLibraryGrid({
    searchTerm,
    selectedGenres,
    selectedYears,
    selectedTags,
    filterBy,
    group,
  });

  const itemQuery = useMemo(
    () =>
      buildLibraryGridRequest({
        userId: user?.Id,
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
      }),
    [
      user?.Id,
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
    ],
  );

  const {
    data,
    isFetching,
    fetchNextPage,
    hasNextPage,
    fetchPreviousPage,
    hasPreviousPage,
    isLoading,
    isError,
    refetch,
  } = useInfiniteQuery(
    libraryGridQueryOptions({
      api,
      userId: user?.Id,
      libraryId,
      collectionType,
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
      enabled: libraryKnown && !groupedCollections && !inRecommendedMode,
    }),
  );

  // Coming back to the grid refreshes it when its data is old: watched marks,
  // filters such as Unplayed and sorts such as Date Played change while a title
  // is open. Random keeps its order, so the viewer keeps their place.
  const randomSortRef = useRef(false);
  randomSortRef.current = sortBy[0] === SortByOption.Random;
  const gridBlurredRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (gridBlurredRef.current && !randomSortRef.current) {
        void queryClient.refetchQueries(
          { queryKey: ["library-items"], type: "active", stale: true },
          { cancelRefetch: false },
        );
      }
      return () => {
        gridBlurredRef.current = true;
      };
    }, [queryClient]),
  );

  // Collections library: Phase 1 fetches all BoxSets with single-column
  // SortName sort, Primary-only images, Tags + Settings (DisplayOrder for
  // 0-RTT tapped-card stand-in), and NO ChildCount. Phase 2 defers favorites
  // and ChildCount until Phase 1 settles so the grid renders immediately.
  const {
    data: collectionsPlain,
    isFetching: allCollectionsFetching,
    isError: allCollectionsError,
    refetch: refetchAllCollections,
  } = useQuery(
    allCollectionsQueryOptions(api, user?.Id, libraryId, sortOrder[0], {
      enabled: collectionsLibrary,
    }),
  );

  const { data: favoriteCollectionIds } = useQuery({
    queryKey: [
      ...FAVORITES_PREFIX,
      "collection-ids",
      api?.basePath,
      user?.Id,
      libraryId,
    ],
    queryFn: async ({ signal }) => {
      if (!api || !user?.Id) return [];
      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          parentId: libraryId,
          includeItemTypes: ["BoxSet"],
          recursive: false,
          filters: ["IsFavorite"],
          enableImages: false,
          enableUserData: false,
          enableTotalRecordCount: false,
          fields: [],
        },
        { signal },
      );
      return (response.data.Items ?? [])
        .map((item) => item.Id)
        .filter((id): id is string => Boolean(id));
    },
    enabled: collectionsLibrary && !!collectionsPlain && !!api && !!user?.Id,
    staleTime: COLLECTIONS_STALE_MS,
  });

  const { data: collectionCounts } = useQuery({
    queryKey: ["collection-counts", api?.basePath, user?.Id, libraryId],
    queryFn: async ({ signal }): Promise<Record<string, number>> => {
      if (!api || !user?.Id) return {};
      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          parentId: libraryId,
          includeItemTypes: ["BoxSet"],
          recursive: false,
          enableImages: false,
          enableUserData: false,
          enableTotalRecordCount: false,
          fields: [ItemFields.ChildCount],
        },
        { signal },
      );
      const counts: Record<string, number> = {};
      for (const item of response.data.Items ?? []) {
        if (item.Id && typeof item.ChildCount === "number") {
          counts[item.Id] = item.ChildCount;
        }
      }
      return counts;
    },
    enabled:
      collectionsLibrary && !!collectionsPlain?.length && !!api && !!user?.Id,
    staleTime: COLLECTIONS_STALE_MS,
  });

  const allCollections = useMemo(() => {
    if (!collectionsPlain) return undefined;
    const hasFavorites = (favoriteCollectionIds?.length ?? 0) > 0;
    const hasCounts =
      collectionCounts !== undefined &&
      Object.keys(collectionCounts).length > 0;
    if (!hasFavorites && !hasCounts) return collectionsPlain;
    const favSet = hasFavorites ? new Set(favoriteCollectionIds) : null;
    return collectionsPlain.map((item) => {
      const id = item.Id;
      if (!id) return item;
      const isFav = favSet?.has(id) ?? false;
      const count = hasCounts ? collectionCounts[id] : undefined;
      if (!isFav && count === undefined) return item;
      return {
        ...item,
        ...(isFav ? { UserData: { ...item.UserData, IsFavorite: true } } : {}),
        ...(count !== undefined ? { ChildCount: count } : {}),
      };
    });
  }, [collectionsPlain, favoriteCollectionIds, collectionCounts]);

  // Compute groups from `collectionsPlain` (Phase 1) so Phase 2 favorites &
  // counts never rebuild `groups` or trigger redundant `listHeader` updates.
  const groups = useMemo(
    () => orderedGroups(collectionsPlain ?? []),
    [collectionsPlain],
  );

  const flatData = useMemo(() => {
    if (groupedCollections) {
      const all = allCollections ?? [];
      return group
        ? all.filter((item) => item.Tags?.includes(groupTag(group)))
        : inGroupOrder(all);
    }
    return (
      (data?.pages.flatMap((p) => p?.Items).filter(Boolean) as BaseItemDto[]) ||
      []
    );
  }, [data, groupedCollections, allCollections, group]);

  // Gate available filters & alphabet index OFF in Recommended mode and defer
  // them behind InteractionManager + 250ms after page 1 lands so SQLite facet/
  // alphabet scans never compete with initial grid layout. Tapping A–Z or any
  // filter chip enables them immediately.
  const gridBusy = groupedCollections
    ? allCollectionsFetching && !allCollections
    : isLoading;
  const gridPageReady =
    !inRecommendedMode && !!library && (flatData.length > 0 || !gridBusy);
  const [postPageReady, setPostPageReady] = useState(false);
  const enablePostPageNow = useCallback(() => setPostPageReady(true), []);

  const prevPostPageLibRef = useRef(libraryId);
  useEffect(() => {
    if (prevPostPageLibRef.current === libraryId) return;
    prevPostPageLibRef.current = libraryId;
    setPostPageReady(false);
  }, [libraryId]);

  useEffect(() => {
    if (!gridPageReady || postPageReady) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handle = InteractionManager.runAfterInteractions(() => {
      timer = setTimeout(() => setPostPageReady(true), 250);
    });
    return () => {
      handle.cancel();
      if (timer !== null) clearTimeout(timer);
    };
  }, [gridPageReady, postPageReady]);

  const { data: availableFilters } = useAvailableItemFilters(
    libraryId,
    gridPageReady && postPageReady,
  );

  const [recommendedReady, setRecommendedReady] = useState(false);
  const prevRecommendedLibraryIdRef = useRef(libraryId);
  useEffect(() => {
    if (prevRecommendedLibraryIdRef.current === libraryId) return;
    prevRecommendedLibraryIdRef.current = libraryId;
    setRecommendedReady(false);
  }, [libraryId]);
  const handleRecommendedReady = useCallback(() => {
    setRecommendedReady(true);
  }, []);

  const gridSettled = groupedCollections
    ? !allCollectionsFetching && allCollections !== undefined
    : !isLoading && !isFetching && data !== undefined;
  useNavTimingStage("library", libraryId, "content", !!library);
  useNavTimingStage(
    "library",
    libraryId,
    "full",
    inRecommendedMode ? recommendedReady : flatData.length > 0 || gridSettled,
  );

  // Adult phones: gently pre-warm the first visible row (top 3 BoxSets) once
  // Collections settles so opening a top regular or streaming collection is instant.
  // Never cancels an already-in-flight TanStack prefetch on blur so a tap adopts it.
  const topVisibleBoxSetIds = useMemo(() => {
    if (!groupedCollections || flatData.length === 0) return "";
    return flatData
      .slice(0, 3)
      .map((item) => item.Id ?? "")
      .join(",");
  }, [groupedCollections, flatData]);

  const flatDataRef = useRef(flatData);
  flatDataRef.current = flatData;

  useEffect(() => {
    if (
      !groupedCollections ||
      !topVisibleBoxSetIds ||
      Platform.isTV ||
      !api ||
      !user?.Id ||
      isPhoneKid(user) ||
      user.Policy?.MaxParentalRating != null ||
      !onlineManager.isOnline()
    ) {
      return;
    }

    let cancelled = false;
    const targets = flatDataRef.current
      .slice(0, 3)
      .filter((item) => item.Type === "BoxSet" && !!item.Id);
    if (targets.length === 0) return;

    const unsubscribeBlur = navigation.addListener("blur", () => {
      cancelled = true;
    });

    const timer = setTimeout(() => {
      void (async () => {
        for (const boxSet of targets) {
          if (cancelled || !onlineManager.isOnline()) return;
          try {
            await prefetchItemRoute(queryClient, api, user, boxSet, {
              isOffline: false,
              isTV: false,
            });
          } catch {
            // Ignore individual warm errors.
          }
        }
      })();
    }, 80);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribeBlur();
    };
  }, [
    groupedCollections,
    topVisibleBoxSetIds,
    api,
    user,
    queryClient,
    navigation,
  ]);

  // RANDOM: one random title from the server with this page's filters,
  // opened (never played), as on the TV
  const openRandom = useCallback(async () => {
    if (!api || !user?.Id || randomBusy) return;
    setRandomBusy(true);
    try {
      const item = await loadRandomItem(api, {
        userId: user.Id,
        parentId: itemQuery.parentId,
        recursive: itemQuery.recursive,
        includeItemTypes: itemQuery.includeItemTypes,
        genres: itemQuery.genres,
        tags: itemQuery.tags,
        years: itemQuery.years,
        filters: itemQuery.filters,
        searchTerm: itemQuery.searchTerm,
      });
      if (item) {
        const nav = getItemNavigation(item, "(libraries)");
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
  }, [api, user?.Id, randomBusy, itemQuery, router]);

  const flashListRef = useRef<FlashListRef<BaseItemDto>>(null);

  // Defer alphabet index until page 1 has rendered so it never saturates HTTP/2
  // or Jellyfin SQLite during initial grid load.
  const {
    data: alphabet,
    isFetching: isAlphabetFetching,
    isError: isAlphabetError,
    refetch: refetchAlphabet,
  } = useQuery({
    queryKey: ["library-items", libraryId, "alphabet", filterSignature],
    queryFn: async ({ signal }) => {
      if (!api) throw new Error("No library server available");
      return loadLibraryAlphabet(async (startIndex, limit) => {
        const response = await getItemsApi(api).getItems(
          {
            ...itemQuery,
            startIndex,
            limit,
            enableImages: false,
            enableUserData: false,
            enableTotalRecordCount: true,
            fields: ["SortName"],
          },
          { signal },
        );
        return response.data;
      }, signal);
    },
    enabled:
      nameSorted &&
      !groupedCollections &&
      !inRecommendedMode &&
      !!api &&
      !!user?.Id &&
      !!library &&
      flatData.length > 0 &&
      postPageReady,
    staleTime: filterBy.length > 0 ? 0 : Freshness.libraryCount,
  });

  const availableLetters = useMemo(
    () => alphabet?.entries.map((entry) => entry.letter) ?? [],
    [alphabet],
  );
  // Unfiltered grid pages are fetched without a count and carry their own length
  // as the total, so the tally and the A–Z rail read the library's own count:
  // cached by the Libraries tab and Home, otherwise fetched after page 1.
  const { data: libraryCount } = useQuery(
    libraryCountQueryOptions(
      api,
      user?.Id,
      { Id: libraryId, CollectionType: collectionType },
      {
        enabled:
          isUnfiltered &&
          !groupedCollections &&
          !inRecommendedMode &&
          libraryKnown &&
          postPageReady,
      },
    ),
  );
  const unfilteredCount = isUnfiltered ? libraryCount : undefined;
  const totalCount = groupedCollections
    ? (allCollections?.length ?? unfilteredCount)
    : ((isUnfiltered ? unfilteredCount : data?.pages?.[0]?.TotalRecordCount) ??
      alphabet?.totalCount);
  const showAlphabet =
    nameSorted && !groupedCollections && (totalCount ?? 0) > pageSize;

  const scrollToPendingLetter = useCallback(() => {
    const id = pendingJumpRef.current;
    if (!id || isFetching) return;
    const index = flatData.findIndex((item) => item.Id === id);
    if (index < 0) {
      if (data?.pages.length && !isError) {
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
  }, [flatData, isFetching, data, isError, refetchAlphabet]);

  const jumpToLetter = useCallback(
    (letter: string) => {
      const entry = alphabet?.entries.find((entry) => entry.letter === letter);
      if (!entry) return;
      Keyboard.dismiss();
      pendingScrollTopRef.current = false;
      pendingJumpRef.current = entry.itemId;
      setActiveLetter(letter);
      const loadedIndex = flatData.findIndex(
        (item) => item.Id === entry.itemId,
      );
      if (loadedIndex >= 0 && flashListRef.current) {
        pendingJumpRef.current = undefined;
        void flashListRef.current.scrollToIndex({
          index: loadedIndex,
          animated: false,
          viewPosition: 0,
        });
        return;
      }
      setJump({
        signature: filterSignature,
        startIndex: Math.floor(entry.index / pageSize) * pageSize,
      });
    },
    [alphabet, flatData, filterSignature, pageSize],
  );

  useEffect(scrollToPendingLetter, [scrollToPendingLetter]);
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<BaseItemDto>[] }) => {
      if (pendingJumpRef.current) return;
      const first = viewableItems.find((entry) => entry.isViewable);
      if (first) setActiveLetter(getLibraryLetter(first.item));
    },
    [],
  );
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 20 }).current;

  // Jump the grid back to the top when the filters or the sort change, reset
  // included, instead of staying deep in the previous result set.
  const pendingScrollTopRef = useRef(false);
  const resetSignatureRef = useRef(`${filterSignature}|${pageSize}`);

  useEffect(() => {
    const signature = `${filterSignature}|${pageSize}`;
    if (resetSignatureRef.current === signature) return;
    resetSignatureRef.current = signature;
    setJump(undefined);
    setPickerOpen(false);
    setActiveLetter(undefined);
    pendingJumpRef.current = undefined;
    flashListRef.current?.scrollToOffset({ offset: 0, animated: false });
    pendingScrollTopRef.current = true;
  }, [filterSignature, pageSize]);

  useEffect(() => {
    if (pendingScrollTopRef.current && !isFetching) {
      pendingScrollTopRef.current = false;
      flashListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [isFetching, flatData]);

  // A typed library does not repeat its type on every card.
  const typedLibrary =
    library?.CollectionType === "movies" ||
    library?.CollectionType === "tvshows";

  const cardBoxStyle = useMemo(() => ({ width: cardWidth }), [cardWidth]);

  const renderItem = useCallback(
    ({ item, index }: { item: BaseItemDto; index: number }) => {
      const cellStyle =
        index % nrOfCols === 0
          ? CELL_START_STYLE
          : (index + 1) % nrOfCols === 0
            ? CELL_END_STYLE
            : CELL_CENTER_STYLE;
      return (
        <TouchableItemRouter style={cellStyle} item={item}>
          <View style={cardBoxStyle}>
            <ItemPoster
              item={item}
              width={cardWidth}
              badge={typedLibrary ? null : undefined}
            />
            {/* Collection art carries the title, as on the TV */}
            {collectionsLibrary ? null : <ItemCardText item={item} />}
          </View>
        </TouchableItemRouter>
      );
    },
    [nrOfCols, cardBoxStyle, cardWidth, typedLibrary, collectionsLibrary],
  );

  const keyExtractor = useCallback((item: BaseItemDto) => item.Id || "", []);
  const generalFilters = useFilterOptions();
  const filterByKeys = useMemo(
    () => generalFilters.map((s) => s.key),
    [generalFilters],
  );

  const libraryTypeLabel =
    library?.CollectionType === "movies"
      ? t("library.item_types.movies")
      : library?.CollectionType === "tvshows"
        ? t("library.item_types.series")
        : library?.CollectionType === "boxsets"
          ? t("library.item_types.boxsets")
          : t("library.item_types.items");
  const sortLabel =
    sortBy[0] === SortByOption.SortName
      ? sortOrder[0] === SortOrderOption.Descending
        ? "Z – A"
        : "A – Z"
      : undefined;

  const handleHeaderLayout = useCallback(
    (event: LayoutChangeEvent) => {
      headerHeightRef.current = event.nativeEvent.layout.height;
      updateRailTop(
        Math.max(0, headerHeightRef.current - scrollOffsetRef.current) + 8,
      );
    },
    [updateRailTop],
  );

  const handleOpenPicker = useCallback(() => {
    Keyboard.dismiss();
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

  const renderStringLabel = useCallback((item: string) => item.toString(), []);
  const renderSortByLabel = useCallback(
    (item: SortByOption) =>
      sortOptions.find((i) => i.key === item)?.value || "",
    [],
  );
  const renderSortOrderLabel = useCallback(
    (item: SortOrderOption) =>
      sortOrderOptions.find((i) => i.key === item)?.value || "",
    [],
  );
  const renderFilterByLabel = useCallback(
    (item: FilterByOption) =>
      generalFilters.find((i) => i.key === item)?.value || "",
    [generalFilters],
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
        <Chip
          label={t("library.random")}
          accent={accent}
          icon={RANDOM_ICON}
          disabled={randomBusy}
          onPress={openRandom}
        />
        <ResetFiltersButton
          libraryId={libraryId}
          hasActiveFilters={hasActiveFilters}
          onReset={resetAllFilters}
        />
        <FilterButton
          accent={accent}
          id={libraryId}
          queryKey='genreFilter'
          options={availableFilters?.Genres ?? EMPTY_STRINGS}
          set={setGenres}
          values={selectedGenres}
          title={t("library.filters.genres")}
          renderItemLabel={renderStringLabel}
        />
        <FilterButton
          accent={accent}
          id={libraryId}
          queryKey='yearFilter'
          options={availableFilters?.Years ?? EMPTY_STRINGS}
          set={setYears}
          values={selectedYears}
          title={t("library.filters.years")}
          renderItemLabel={renderStringLabel}
        />
        {collectionsLibrary ? null : (
          <FilterButton
            accent={accent}
            id={libraryId}
            queryKey='tagsFilter'
            options={availableFilters?.Tags ?? EMPTY_STRINGS}
            set={setTags}
            values={selectedTags}
            title={t("library.filters.tags")}
            renderItemLabel={renderStringLabel}
          />
        )}
        <FilterButton
          accent={accent}
          showValue
          id={libraryId}
          queryKey='sortBy'
          options={SORT_BY_KEYS}
          set={setSortBy}
          values={sortBy}
          title={t("library.filters.sort_by")}
          renderItemLabel={renderSortByLabel}
        />
        <FilterButton
          accent={accent}
          showValue
          id={libraryId}
          queryKey='sortOrder'
          options={SORT_ORDER_KEYS}
          set={setSortOrder}
          values={sortOrder}
          title={t("library.filters.sort_order")}
          renderItemLabel={renderSortOrderLabel}
        />
        <FilterButton
          accent={accent}
          id={libraryId}
          queryKey='filters'
          options={filterByKeys}
          set={setFilter}
          values={filterBy}
          title={t("library.filters.filter_by")}
          renderItemLabel={renderFilterByLabel}
        />
      </ScrollView>
    ),
    [
      postPageReady,
      handleFilterBarTouchCapture,
      t,
      accent,
      randomBusy,
      openRandom,
      libraryId,
      hasActiveFilters,
      resetAllFilters,
      availableFilters,
      setGenres,
      selectedGenres,
      renderStringLabel,
      setYears,
      selectedYears,
      collectionsLibrary,
      setTags,
      selectedTags,
      setSortBy,
      sortBy,
      renderSortByLabel,
      setSortOrder,
      sortOrder,
      renderSortOrderLabel,
      filterByKeys,
      setFilter,
      filterBy,
      renderFilterByLabel,
    ],
  );

  // An element, not a component: a component recreated on every render would
  // remount the header and drop the search field's focus on each keystroke.
  const listHeader = useMemo(
    () => (
      <View
        onLayout={handleHeaderLayout}
        style={{
          marginLeft: -(insets.left + Sizes.gutter),
          marginRight: -(insets.right + Sizes.gutter + railGutter),
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <PageHead
          eyebrow={
            totalCount !== undefined
              ? `${t("tabs.library")} · ${totalCount} ${libraryTypeLabel}`
              : t("tabs.library")
          }
          title={library?.Name ?? ""}
          trailing={sortLabel}
          right={
            showAlphabet ? (
              <Pressable
                onPress={handleOpenPicker}
                accessibilityRole='button'
                accessibilityLabel={t("library.alphabet.title")}
                style={SORT_BUTTON_STYLE}
              >
                <Text variant='headTally' accent={accent}>
                  {sortLabel}
                </Text>
              </Pressable>
            ) : undefined
          }
          accent={accent}
          bleedRule
        />
        {mainLibrary ? (
          <LibraryViewToggle
            value='library'
            accent={accent}
            onChange={setView}
          />
        ) : null}
        <LibrarySearchField
          libraryId={libraryId}
          placeholder={t("library.search_placeholder", {
            name: library?.Name ?? "",
          })}
          accent={accent}
          draftRef={searchDraftRef}
          onSearchTermChange={setSearchTerm}
        />
        {filterBar}
        {collectionsLibrary && groups.length > 0 ? (
          // Phone only (owner, 2026-10-16): ALL, then a GROUPS menu holding
          // the TV's group buttons in the owner's order
          <View style={GROUPS_ROW_STYLE}>
            <Chip
              label={t("library.all_groups")}
              selected={group === null}
              accent={accent}
              onPress={() => setGroup(null)}
            />
            <Chip
              label={
                group ? `${t("library.groups")}: ${group}` : t("library.groups")
              }
              selected={group !== null}
              accent={accent}
              caret
              onPress={() =>
                showModal(
                  <NeonListMenu
                    title={t("library.groups")}
                    accent={accent}
                    options={groups.map((name) => ({
                      value: name,
                      title: name,
                    }))}
                    selection={group}
                    onSelect={(value) => setGroup(value)}
                    onClose={hideModal}
                  />,
                  { menu: true },
                )
              }
            />
          </View>
        ) : null}
      </View>
    ),
    [
      handleHeaderLayout,
      handleOpenPicker,
      mainLibrary,
      collectionsLibrary,
      groups,
      group,
      showModal,
      hideModal,
      libraryId,
      accent,
      library?.Name,
      totalCount,
      libraryTypeLabel,
      sortLabel,
      railGutter,
      showAlphabet,
      t,
      insets.left,
      insets.right,
      filterBar,
    ],
  );

  const gridExtraData = useMemo(
    () => [nrOfCols, cardWidth],
    [nrOfCols, cardWidth],
  );

  const handleScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = nativeEvent.contentOffset.y;
      const movingUp = offset < scrollOffsetRef.current;
      scrollOffsetRef.current = offset;
      updateRailTop(Math.max(0, headerHeightRef.current - offset) + 8);
      // Load earlier pages only after an upward scroll. Mounting a jumped
      // page at the start must not immediately fetch the whole prefix.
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

  // FlashList reports the end once until its data changes. Reaching it while a
  // saved grid is refreshing is remembered, or a refresh that brings back the
  // same titles would leave the list stuck there.
  const endReachedWhileFetchingRef = useRef(false);
  const handleEndReached = useCallback(() => {
    if (isFetching) {
      endReachedWhileFetchingRef.current = true;
      return;
    }
    if (hasNextPage) void fetchNextPage({ cancelRefetch: false });
  }, [hasNextPage, isFetching, fetchNextPage]);
  useEffect(() => {
    if (isFetching || !endReachedWhileFetchingRef.current) return;
    endReachedWhileFetchingRef.current = false;
    if (hasNextPage && !isError) void fetchNextPage({ cancelRefetch: false });
  }, [isFetching, hasNextPage, isError, fetchNextPage]);

  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: 24,
      paddingLeft: insets.left + Sizes.gutter,
      paddingRight: insets.right + Sizes.gutter + railGutter,
    }),
    [insets.left, insets.right, railGutter],
  );

  if (inRecommendedMode && library) {
    return (
      <View style={STAGE_STYLE}>
        <LibraryRecommended
          key={libraryId}
          library={library}
          accent={accent}
          eyebrow={t("tabs.library")}
          onChangeView={setView}
          onInitialRowsReady={handleRecommendedReady}
        />
      </View>
    );
  }

  const busy =
    isLoading ||
    isLibraryLoading ||
    (groupedCollections && allCollectionsFetching && !allCollections);
  const listError = groupedCollections ? allCollectionsError : isError;

  return (
    <View style={STAGE_STYLE}>
      <LoadingLine accent={accent} active={busy || isFetching} />
      <FlashList
        ref={flashListRef}
        // A fresh list per Collections group, so switching (ALL included)
        // starts at the top. No orientation in key: FlashList v2 updates
        // columns synchronously via numColumns + extraData without remounting.
        key={group ?? "all"}
        ListEmptyComponent={
          busy ? (
            <View style={LOADER_WRAP_STYLE}>
              <Loader />
            </View>
          ) : (
            <View style={EMPTY_WRAP_STYLE}>
              <Text variant='section' muted>
                {t(
                  listError
                    ? "library.alphabet.load_error"
                    : "library.no_results",
                )}
              </Text>
              {listError && (
                <Pressable
                  onPress={() =>
                    void (groupedCollections
                      ? refetchAllCollections()
                      : refetch())
                  }
                  accessibilityRole='button'
                  style={RETRY_STYLE}
                >
                  <Text accent={accent}>{t("states.retry")}</Text>
                </Pressable>
              )}
            </View>
          )
        }
        data={flatData}
        renderItem={renderItem}
        extraData={gridExtraData}
        keyExtractor={keyExtractor}
        numColumns={nrOfCols}
        onLoad={scrollToPendingLetter}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        onScroll={handleScroll}
        scrollEventThrottle={64}
        showsVerticalScrollIndicator={!showAlphabet}
        onEndReached={handleEndReached}
        onEndReachedThreshold={1}
        ListHeaderComponent={listHeader}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        contentContainerStyle={contentContainerStyle}
        ItemSeparatorComponent={GridSeparator}
      />
      {showAlphabet && (
        <AlphabetRailOverlay
          railTopRef={railTopRef}
          railTopListenerRef={railTopListenerRef}
          accent={accent}
          activeLetter={activeLetter}
          availableLetters={availableLetters}
          descending={sortOrder[0] === SortOrderOption.Descending}
          loading={isAlphabetFetching && !alphabet}
          failed={isAlphabetError}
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

const TVLibraryPage: React.FC<{ searchParams: LibraryRouteParams }> = ({
  searchParams,
}) => {
  const {
    TVFilterButton,
    TVFocusablePoster,
    TVPosterCard,
    useScaledTVPosterSizes,
    useScaledTVTypography,
    useTVItemActionModal,
    useTVOptionModal,
  } = tvModules!;
  const { libraryId, fromSeeAll } = searchParams;

  const typography = useScaledTVTypography();
  const posterSizes = useScaledTVPosterSizes();
  const [api] = useAtom(apiAtom);
  const [user] = useAtom(userAtom);

  const [selectedGenres, setSelectedGenres] = useAtom(genreFilterAtom);
  const [selectedYears, setSelectedYears] = useAtom(yearFilterAtom);
  const [selectedTags, setSelectedTags] = useAtom(tagsFilterAtom);
  const [sortBy, _setSortBy] = useAtom(sortByAtom);
  const [filterBy, _setFilterBy] = useAtom(filterByAtom);
  const [sortOrder, _setSortOrder] = useAtom(sortOrderAtom);
  const [sortByPreference, setSortByPreference] = useAtom(sortByPreferenceAtom);
  const [filterByPreference, setFilterByPreference] = useAtom(
    FilterByPreferenceAtom,
  );
  const [sortOrderPreference, setOrderByPreference] = useAtom(
    sortOrderPreferenceAtom,
  );
  const [genrePreference, setGenrePreference] = useAtom(genrePreferenceAtom);
  const [yearPreference, setYearPreference] = useAtom(yearPreferenceAtom);
  const [tagPreference, setTagPreference] = useAtom(tagPreferenceAtom);

  useOrientation();
  const insets = useSafeAreaInsets();
  const [filtersReady, setFiltersReady] = useState(false);

  const { t } = useTranslation();
  const router = useRouter();
  const { showOptions } = useTVOptionModal();

  useFocusEffect(
    useCallback(() => {
      if (fromSeeAll !== "true") return;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        router.replace("/(auth)/(tabs)/(libraries)");
        return true;
      });
      return () => sub.remove();
    }, [fromSeeAll, router]),
  );
  const { showItemActions } = useTVItemActionModal();

  // TV Filter queries
  const { data: tvGenreOptions } = useQuery({
    queryKey: ["filters", "Genres", "tvGenreFilter", libraryId],
    queryFn: async () => {
      if (!api) return [];
      const response = await getFilterApi(api).getQueryFiltersLegacy({
        userId: user?.Id,
        parentId: libraryId,
      });
      return response.data.Genres || [];
    },
    enabled: !!api && !!user?.Id && !!libraryId,
  });

  const { data: tvYearOptions } = useQuery({
    queryKey: ["filters", "Years", "tvYearFilter", libraryId],
    queryFn: async () => {
      if (!api) return [];
      const response = await getFilterApi(api).getQueryFiltersLegacy({
        userId: user?.Id,
        parentId: libraryId,
      });
      return response.data.Years || [];
    },
    enabled: !!api && !!user?.Id && !!libraryId,
  });

  const { data: tvTagOptions } = useQuery({
    queryKey: ["filters", "Tags", "tvTagFilter", libraryId],
    queryFn: async () => {
      if (!api) return [];
      const response = await getFilterApi(api).getQueryFiltersLegacy({
        userId: user?.Id,
        parentId: libraryId,
      });
      return response.data.Tags || [];
    },
    enabled: !!api && !!user?.Id && !!libraryId,
  });

  const appliedUrlParamsRef = useRef<string | null>(null);
  const currentFiltersRef = useRef({
    sortBy,
    sortOrder,
    filterBy,
    selectedGenres,
    selectedYears,
    selectedTags,
  });
  currentFiltersRef.current = {
    sortBy,
    sortOrder,
    filterBy,
    selectedGenres,
    selectedYears,
    selectedTags,
  };
  const blurSnapshotRef = useRef<typeof currentFiltersRef.current | null>(null);
  const focusNavigation = useNavigation();
  useEffect(
    () =>
      focusNavigation.addListener("blur", () => {
        blurSnapshotRef.current = currentFiltersRef.current;
      }),
    [focusNavigation],
  );

  useFocusEffect(
    useCallback(() => {
      const snapshot = blurSnapshotRef.current;
      if (snapshot) {
        blurSnapshotRef.current = null;
        _setSortBy(snapshot.sortBy);
        _setSortOrder(snapshot.sortOrder);
        _setFilterBy(snapshot.filterBy);
        setSelectedGenres(snapshot.selectedGenres);
        setSelectedYears(snapshot.selectedYears);
        setSelectedTags(snapshot.selectedTags);
        setFiltersReady(true);
        return () => setFiltersReady(false);
      }

      const urlParamsKey = `${searchParams.sortBy ?? ""}|${
        searchParams.sortOrder ?? ""
      }|${searchParams.filterBy ?? ""}`;
      const urlParamsAreNew = appliedUrlParamsRef.current !== urlParamsKey;
      appliedUrlParamsRef.current = urlParamsKey;

      const urlSortBy = urlParamsAreNew
        ? (searchParams.sortBy as SortByOption | undefined)
        : undefined;
      const urlSortOrder = urlParamsAreNew
        ? (searchParams.sortOrder as SortOrderOption | undefined)
        : undefined;
      const urlFilterBy = urlParamsAreNew
        ? (searchParams.filterBy as FilterByOption | undefined)
        : undefined;

      if (
        urlSortOrder &&
        Object.values(SortOrderOption).includes(urlSortOrder)
      ) {
        _setSortOrder([urlSortOrder]);
      } else {
        const sop = getSortOrderPreference(libraryId, sortOrderPreference);
        _setSortOrder([sop || SortOrderOption.Ascending]);
      }

      if (urlSortBy && Object.values(SortByOption).includes(urlSortBy)) {
        _setSortBy([urlSortBy]);
      } else {
        const obp = getSortByPreference(libraryId, sortByPreference);
        _setSortBy([obp || SortByOption.SortName]);
      }

      if (urlFilterBy && Object.values(FilterByOption).includes(urlFilterBy)) {
        _setFilterBy([urlFilterBy]);
      } else {
        const fp = getFilterByPreference(libraryId, filterByPreference);
        _setFilterBy(fp ? [fp] : []);
      }

      setSelectedGenres(getMultiFilterPreference(libraryId, genrePreference));
      setSelectedYears(getMultiFilterPreference(libraryId, yearPreference));
      setSelectedTags(getMultiFilterPreference(libraryId, tagPreference));
      setFiltersReady(true);
      return () => setFiltersReady(false);
    }, [
      libraryId,
      sortOrderPreference,
      sortByPreference,
      _setSortOrder,
      _setSortBy,
      filterByPreference,
      _setFilterBy,
      genrePreference,
      yearPreference,
      tagPreference,
      setSelectedGenres,
      setSelectedYears,
      setSelectedTags,
      searchParams.sortBy,
      searchParams.sortOrder,
      searchParams.filterBy,
    ]),
  );

  const setSortBy = useCallback(
    (sortBy: SortByOption[]) => {
      const sop = getSortByPreference(libraryId, sortByPreference);
      if (sortBy[0] !== sop) {
        setSortByPreference({ ...sortByPreference, [libraryId]: sortBy[0] });
      }
      _setSortBy(sortBy);
    },
    [libraryId, sortByPreference, setSortByPreference, _setSortBy],
  );

  const setSortOrder = useCallback(
    (sortOrder: SortOrderOption[]) => {
      const sop = getSortOrderPreference(libraryId, sortOrderPreference);
      if (sortOrder[0] !== sop) {
        setOrderByPreference({
          ...sortOrderPreference,
          [libraryId]: sortOrder[0],
        });
      }
      _setSortOrder(sortOrder);
    },
    [libraryId, sortOrderPreference, setOrderByPreference, _setSortOrder],
  );

  const setFilter = useCallback(
    (filterBy: FilterByOption[]) => {
      const fp = getFilterByPreference(libraryId, filterByPreference);
      if (filterBy[0] !== fp) {
        setFilterByPreference({
          ...filterByPreference,
          [libraryId]: filterBy[0],
        });
      }
      _setFilterBy(filterBy);
    },
    [libraryId, filterByPreference, setFilterByPreference, _setFilterBy],
  );

  const setGenres = useCallback(
    (genres: string[]) => {
      setGenrePreference({ ...genrePreference, [libraryId]: genres });
      setSelectedGenres(genres);
    },
    [libraryId, genrePreference, setGenrePreference, setSelectedGenres],
  );

  const setYears = useCallback(
    (years: string[]) => {
      setYearPreference({ ...yearPreference, [libraryId]: years });
      setSelectedYears(years);
    },
    [libraryId, yearPreference, setYearPreference, setSelectedYears],
  );

  const setTags = useCallback(
    (tags: string[]) => {
      setTagPreference({ ...tagPreference, [libraryId]: tags });
      setSelectedTags(tags);
    },
    [libraryId, tagPreference, setTagPreference, setSelectedTags],
  );

  const pageSize = 36;

  const { data: library, isLoading: isLibraryLoading } = useQuery({
    queryKey: ["library", libraryId],
    queryFn: async ({ signal }) => {
      if (!api) return null;
      const response = await getUserLibraryApi(api).getItem(
        {
          itemId: libraryId,
          userId: user?.Id,
        },
        { signal },
      );
      return response.data;
    },
    enabled: !!api && !!user?.Id && !!libraryId,
    staleTime: Freshness.catalog,
  });

  const libraryKnown = !!library;
  const libraryName = library?.Name;
  const collectionType = library?.CollectionType;

  const navigation = useNavigation();
  useEffect(() => {
    navigation.setOptions({
      title: libraryName || "",
    });
  }, [navigation, libraryName]);

  const accent = libraryAccent(library?.CollectionType, library?.Name);
  useSetPageAccent(library ? accent : undefined);

  const didCollapseRef = useRef(false);
  useEffect(() => {
    if (fromSeeAll !== "true" || didCollapseRef.current) return;
    const state = navigation.getState();
    if (state?.routes && state.routes.length > 1) {
      didCollapseRef.current = true;
      const top = state.routes[state.routes.length - 1];
      navigation.reset({ index: 0, routes: [top] } as any);
    }
  }, [navigation, fromSeeAll]);

  const itemQuery = useMemo((): ItemsApiGetItemsRequest => {
    const itemType = libraryGridItemType(collectionType);
    return {
      userId: user?.Id,
      parentId: libraryId,
      sortBy: deduplicatedSortBy(sortBy[0]),
      sortOrder: [sortOrder[0]],
      enableImageTypes: ["Primary", "Backdrop", "Banner", "Thumb"],
      filters: filterBy as ItemFilter[],
      recursive: true,
      imageTypeLimit: 1,
      fields: ["PrimaryImageAspectRatio", "SortName", "ChildCount"],
      genres: selectedGenres,
      tags: selectedTags,
      years: selectedYears.map((year) => Number.parseInt(year, 10)),
      includeItemTypes: itemType ? [itemType] : undefined,
      ...(collectionType === "playlists" ? { mediaTypes: ["Video"] } : {}),
    };
  }, [
    user?.Id,
    libraryId,
    collectionType,
    selectedGenres,
    selectedYears,
    selectedTags,
    sortBy,
    sortOrder,
    filterBy,
  ]);

  const fetchItems = useCallback(
    async ({
      pageParam,
      signal,
    }: {
      pageParam: number;
      signal?: AbortSignal;
    }): Promise<BaseItemDtoQueryResult | null> => {
      if (!api || !libraryKnown) return null;
      const response = await getItemsApi(api).getItems(
        { ...itemQuery, limit: pageSize, startIndex: pageParam },
        { signal },
      );
      return response.data || null;
    },
    [api, libraryKnown, itemQuery],
  );

  const { data, isFetching, fetchNextPage, hasNextPage, isLoading } =
    useInfiniteQuery({
      queryKey: [
        "library-items",
        libraryId,
        selectedGenres,
        selectedYears,
        selectedTags,
        sortBy,
        sortOrder,
        filterBy,
        "",
        0,
        pageSize,
        null,
      ],
      queryFn: fetchItems,
      getNextPageParam: (lastPage, _pages, lastPageParam) =>
        getNextLibraryPage(lastPage, lastPageParam),
      getPreviousPageParam: (_firstPage, _pages, firstPageParam) =>
        getPreviousLibraryPage(firstPageParam, pageSize),
      initialPageParam: 0,
      staleTime:
        filterBy.length > 0 ||
        sortBy.some((value) =>
          [
            SortByOption.DatePlayed,
            SortByOption.PlayCount,
            SortByOption.Random,
          ].includes(value),
        )
          ? 0
          : Freshness.catalog,
      enabled: !!api && !!user?.Id && !!library && filtersReady,
    });

  const flatData = useMemo(
    () =>
      (data?.pages.flatMap((p) => p?.Items).filter(Boolean) as BaseItemDto[]) ||
      [],
    [data],
  );

  const generalFilters = useFilterOptions();
  const { hasActiveFilters, resetAllFilters } = useFilterReset(libraryId);

  const renderTVItem = useCallback(
    (item: BaseItemDto) => {
      const handlePress = () => {
        if (item.Type === "Playlist") {
          router.push({
            pathname: "/(auth)/(tabs)/(libraries)/[libraryId]",
            params: { libraryId: item.Id! },
          });
          return;
        }
        const navTarget = getItemNavigation(item, "(libraries)");
        router.push(navTarget as any);
      };

      if (item.Type === "Playlist") {
        const playlistImageUrl = getPrimaryImageUrl({
          api,
          item,
          width: TV_PLAYLIST_SQUARE_SIZE * 2,
        });

        return (
          <View
            key={item.Id}
            style={{
              width: TV_PLAYLIST_SQUARE_SIZE,
              alignItems: "center",
            }}
          >
            <TVFocusablePoster
              onPress={handlePress}
              onLongPress={() => showItemActions(item)}
            >
              <View
                style={{
                  width: TV_PLAYLIST_SQUARE_SIZE,
                  aspectRatio: 1,
                  borderRadius: 16,
                  overflow: "hidden",
                  backgroundColor: "#1a1a1a",
                }}
              >
                <Image
                  source={playlistImageUrl ? { uri: playlistImageUrl } : null}
                  style={{ width: "100%", height: "100%" }}
                  contentFit='cover'
                  cachePolicy='memory-disk'
                />
              </View>
            </TVFocusablePoster>
            <View style={{ marginTop: 12, alignItems: "center" }}>
              <Text
                numberOfLines={1}
                style={{
                  fontSize: typography.callout,
                  color: "#FFFFFF",
                  textAlign: "center",
                }}
              >
                {item.Name}
              </Text>
            </View>
          </View>
        );
      }

      return (
        <TVPosterCard
          key={item.Id}
          item={item}
          orientation='vertical'
          onPress={handlePress}
          onLongPress={() => showItemActions(item)}
          width={posterSizes.poster}
        />
      );
    },
    [router, showItemActions, api, typography, posterSizes.poster],
  );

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

  const tvFilterByOptions = useMemo(
    (): TVOptionItem<string>[] => [
      {
        label: t("library.filters.all"),
        value: "__all__",
        selected: filterBy.length === 0,
      },
      ...generalFilters.map((option) => ({
        label: option.value,
        value: option.key,
        selected: filterBy.includes(option.key),
      })),
    ],
    [filterBy, generalFilters, t],
  );

  const handleShowGenreFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.genres"),
      options: tvGenreFilterOptions,
      onSelect: (value: string) => {
        if (value === "__all__") {
          setGenres([]);
        } else if (selectedGenres.includes(value)) {
          setGenres(selectedGenres.filter((g) => g !== value));
        } else {
          setGenres([...selectedGenres, value]);
        }
      },
    });
  }, [showOptions, t, tvGenreFilterOptions, selectedGenres, setGenres]);

  const handleShowYearFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.years"),
      options: tvYearFilterOptions,
      onSelect: (value: string) => {
        if (value === "__all__") {
          setYears([]);
        } else if (selectedYears.includes(value)) {
          setYears(selectedYears.filter((y) => y !== value));
        } else {
          setYears([...selectedYears, value]);
        }
      },
    });
  }, [showOptions, t, tvYearFilterOptions, selectedYears, setYears]);

  const handleShowTagFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.tags"),
      options: tvTagFilterOptions,
      onSelect: (value: string) => {
        if (value === "__all__") {
          setTags([]);
        } else if (selectedTags.includes(value)) {
          setTags(selectedTags.filter((tag) => tag !== value));
        } else {
          setTags([...selectedTags, value]);
        }
      },
    });
  }, [showOptions, t, tvTagFilterOptions, selectedTags, setTags]);

  const handleShowSortByFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.sort_by"),
      options: tvSortByOptions,
      onSelect: (value: SortByOption) => {
        setSortBy([value]);
      },
    });
  }, [showOptions, t, tvSortByOptions, setSortBy]);

  const handleShowSortOrderFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.sort_order"),
      options: tvSortOrderOptions,
      onSelect: (value: SortOrderOption) => {
        setSortOrder([value]);
      },
    });
  }, [showOptions, t, tvSortOrderOptions, setSortOrder]);

  const handleShowFilterByFilter = useCallback(() => {
    showOptions({
      title: t("library.filters.filter_by"),
      options: tvFilterByOptions,
      onSelect: (value: string) => {
        if (value === "__all__") {
          _setFilterBy([]);
        } else {
          setFilter([value as FilterByOption]);
        }
      },
    });
  }, [showOptions, t, tvFilterByOptions, setFilter, _setFilterBy]);

  if (isLoading || isLibraryLoading) {
    return (
      <View className='w-full h-full flex items-center justify-center'>
        <Loader />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{
        paddingTop: insets.top + 100,
        paddingBottom: insets.bottom + 60,
        paddingHorizontal: insets.left + TV_HORIZONTAL_PADDING,
      }}
      onScroll={({ nativeEvent }) => {
        const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
        const isNearBottom =
          layoutMeasurement.height + contentOffset.y >=
          contentSize.height - 500;
        if (isNearBottom && hasNextPage && !isFetching) {
          void fetchNextPage({ cancelRefetch: false });
        }
      }}
      scrollEventThrottle={400}
    >
      {/* Filter bar */}
      <View
        style={{
          flexDirection: "row",
          flexWrap: "nowrap",
          justifyContent: "center",
          paddingBottom: 24,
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
        <TVFilterButton
          label={t("library.filters.filter_by")}
          value={
            filterBy.length > 0
              ? generalFilters.find((o) => o.key === filterBy[0])?.value || ""
              : t("library.filters.all")
          }
          onPress={handleShowFilterByFilter}
          hasActiveFilter={filterBy.length > 0}
        />
      </View>

      {/* Grid with flexWrap */}
      {flatData.length === 0 ? (
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 100,
          }}
        >
          <Text style={{ fontSize: typography.body, color: "#737373" }}>
            {t("library.no_results")}
          </Text>
        </View>
      ) : (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            justifyContent: "center",
            gap: TV_ITEM_GAP,
          }}
        >
          {flatData.map((item) => renderTVItem(item))}
        </View>
      )}

      {/* Loading indicator */}
      {isFetching && (
        <View style={{ paddingVertical: 20 }}>
          <Loader />
        </View>
      )}
    </ScrollView>
  );
};

const Page = () => {
  const searchParams = useLocalSearchParams() as LibraryRouteParams;
  if (Platform.isTV) {
    return <TVLibraryPage searchParams={searchParams} />;
  }
  return <MobileLibraryPage searchParams={searchParams} />;
};

export default React.memo(Page);
