import type { Api } from "@jellyfin/sdk";
import {
  type BaseItemDto,
  BaseItemKind,
  type BaseItemPerson,
  type ImageType,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi, getSearchApi } from "@jellyfin/sdk/lib/utils/api";
import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { useLocalSearchParams, useSegments } from "expo-router";
import { useAtomValue } from "jotai";
import orderBy from "lodash/orderBy";
import uniqBy from "lodash/uniqBy";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dimensions,
  Platform,
  ScrollView,
  type TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/Button";
import ContinueWatchingPoster from "@/components/ContinueWatchingPoster";
import { Chip } from "@/components/common/Chip";
import { LoadingLine } from "@/components/common/LoadingLine";
import { PageHead } from "@/components/common/PageHead";
import { prefetchServerImage } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import {
  getItemNavigation,
  TouchableItemRouter,
} from "@/components/common/TouchableItemRouter";
import { ItemCardText } from "@/components/ItemCardText";
import MoviePoster from "@/components/posters/MoviePoster";
import SeriesPoster from "@/components/posters/SeriesPoster";
import { LoadingSkeleton } from "@/components/search/LoadingSkeleton";
import { SearchField } from "@/components/search/SearchField";
import { SearchItemWrapper } from "@/components/search/SearchItemWrapper";
import { TVSearchPage } from "@/components/search/TVSearchPage";
import { PersonAvatar } from "@/components/series/CastAndCrew";
import { NeonBoard, sectionAccent } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import { useJellyseerr } from "@/hooks/useJellyseerr";
import { useSearchQuery } from "@/hooks/useSearchQuery";
import { useSearchResultPrefetch } from "@/hooks/useSearchResultPrefetch";
import {
  prefetchTitleIndexIfStale,
  useBatchedIndexedTitles,
  useIndexedTitles,
  useTitleIndex,
} from "@/hooks/useTitleSearch";
import { useTVItemActionModal } from "@/hooks/useTVItemActionModal";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { usePageAccent, useSetPageAccent } from "@/utils/atoms/pageAccent";
import { useSetting } from "@/utils/atoms/settings";
import { getIntegrationHeaders } from "@/utils/customHeaders";
import { eventBus } from "@/utils/eventBus";
import { BACKDROP_QUALITY, imageWidthFor } from "@/utils/imageSizes";
import { isCancellation } from "@/utils/isCancellation";
import { getBackdropUrl } from "@/utils/jellyfin/image/getBackdropUrl";
import { getPrimaryImageUrl } from "@/utils/jellyfin/image/getPrimaryImageUrl";
import {
  partitionMediaHints,
  searchHintToBaseItemDto,
} from "@/utils/jellyfin/searchHints";
import { MediaType } from "@/utils/jellyseerr/server/constants/media";
import type {
  MovieResult,
  PersonResult,
  TvResult,
} from "@/utils/jellyseerr/server/models/Search";
import {
  markNavStart,
  useFocusNavTimingStage,
  useNavTimingStage,
} from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { createStreamystatsApi } from "@/utils/streamystats";
import { holdTappedPerson } from "@/utils/tappedCard";
import { matchTitles, mergeSearchResults } from "@/utils/titleSearch";

type SearchType = "Library" | "Discover";

const exampleSearches = [
  "Lord of the rings",
  "Avengers",
  "Game of Thrones",
  "Breaking Bad",
  "Stranger Things",
  "The Mandalorian",
];

const POSTER_CARD_STYLE = { width: Sizes.posterSmall.w };
const EPISODE_CARD_STYLE = { width: Sizes.thumbSmall.w };
const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage };
const SKELETON_WRAPPER_STYLE = { marginTop: 4 };
const RETRY_STYLE = {
  paddingHorizontal: Sizes.gutter,
  paddingTop: 12,
  gap: 8,
};
const EXAMPLES_STYLE = {
  flexDirection: "row" as const,
  flexWrap: "wrap" as const,
  gap: 8,
  paddingHorizontal: Sizes.gutter,
  paddingTop: 16,
};

function imageTypesForSearch(types: BaseItemKind[]): ImageType[] {
  if (types.length === 1) {
    if (types[0] === "Person") return ["Primary"];
    if (types[0] === "Episode") return ["Primary", "Thumb"];
  }
  return ["Primary", "Backdrop"];
}

function personHeroUri(api: Api, item: BaseItemDto): string | null {
  const width = imageWidthFor(Dimensions.get("window").width);
  if (item.BackdropImageTags?.[0]) {
    return getBackdropUrl({
      api,
      item,
      quality: BACKDROP_QUALITY,
      width,
    });
  }
  if (item.ImageTags?.Primary) {
    return getPrimaryImageUrl({
      api,
      item,
      quality: BACKDROP_QUALITY,
      width,
    });
  }
  return null;
}

async function runCategorySearch({
  api,
  userId,
  searchEngine,
  streamyStatsServerUrl,
  marlinServerUrl,
  types,
  query,
  signal,
}: {
  api: Api | null;
  userId: string | undefined;
  searchEngine: "Jellyfin" | "Marlin" | "Streamystats";
  streamyStatsServerUrl: string | undefined;
  marlinServerUrl: string | undefined;
  types: BaseItemKind[];
  query: string;
  signal?: AbortSignal;
}): Promise<BaseItemDto[]> {
  if (!api || !query) {
    return [];
  }

  try {
    if (searchEngine === "Jellyfin") {
      const searchApi = await getItemsApi(api).getItems(
        {
          searchTerm: query,
          limit: 10,
          includeItemTypes: types,
          recursive: true,
          userId,
          enableTotalRecordCount: false,
          enableUserData:
            types.length === 1 && types[0] === "Person" ? false : undefined,
          imageTypeLimit: 1,
          enableImageTypes: imageTypesForSearch(types),
        },
        { signal },
      );

      return (searchApi.data.Items as BaseItemDto[]) || [];
    }

    if (searchEngine === "Streamystats") {
      if (!streamyStatsServerUrl || !api.accessToken) {
        return [];
      }

      const streamyStatsApi = createStreamystatsApi({
        serverUrl: streamyStatsServerUrl,
        jellyfinToken: api.accessToken,
      });

      const typeMap: Record<BaseItemKind, string> = {
        Movie: "movies",
        Series: "series",
        Episode: "episodes",
        Person: "actors",
        BoxSet: "movies",
      } as Record<BaseItemKind, string>;

      const categoryType = types.length === 1 ? typeMap[types[0]] : "media";
      const response = await streamyStatsApi.searchIds(
        query,
        categoryType as "movies" | "series" | "episodes" | "actors" | "media",
        10,
        signal,
      );

      const allIds: string[] = [
        ...(response.data.movies || []),
        ...(response.data.series || []),
        ...(response.data.episodes || []),
        ...(response.data.actors || []),
      ];

      if (!allIds.length) {
        return [];
      }

      const itemsResponse = await getItemsApi(api).getItems(
        {
          ids: allIds,
          enableTotalRecordCount: false,
          imageTypeLimit: 1,
          enableImageTypes: ["Primary", "Backdrop", "Thumb"],
        },
        { signal },
      );

      return (itemsResponse.data.Items as BaseItemDto[]) || [];
    }

    // Marlin search
    if (!marlinServerUrl) {
      return [];
    }

    const url = `${marlinServerUrl}/search?q=${encodeURIComponent(query)}&includeItemTypes=${types
      .map((type) => encodeURIComponent(type))
      .join("&includeItemTypes=")}`;

    const response1 = await axios.get(url, {
      signal,
      headers: getIntegrationHeaders("marlin"),
    });

    const ids = response1.data.ids;

    if (!ids?.length) {
      return [];
    }

    const response2 = await getItemsApi(api).getItems(
      {
        ids,
        enableTotalRecordCount: false,
        imageTypeLimit: 1,
        enableImageTypes: ["Primary", "Backdrop", "Thumb"],
      },
      { signal },
    );

    return (response2.data.Items as BaseItemDto[]) || [];
  } catch (error) {
    // Cancellation is normal here (every keystroke supersedes the last) and
    // must stay quiet. Everything else has to surface: swallowing it made a
    // network failure indistinguishable from "no matches".
    if (isCancellation(error)) {
      return [];
    }
    throw error;
  }
}

export default function SearchPage() {
  if (Platform.isTV) {
    return <TVSearchPageContainer />;
  }
  return <MobileSearchPage />;
}

function SearchTabTimingProbe() {
  useFocusNavTimingStage("search", "tab", "content", true);
  useFocusNavTimingStage("search", "tab", "full", true);
  return null;
}

/**
 * Hydrates the title index off-render and refreshes it in the background when
 * missing or >6h stale without mounting a `useQuery` observer on empty Search.
 */
function TitleIndexHydrator({ enabled }: { enabled: boolean }) {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || !api || !user?.Id) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void prefetchTitleIndexIfStale(
        queryClient,
        api,
        user,
        controller.signal,
      ).catch(() => undefined);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, api, user, queryClient]);

  return null;
}

const ExampleSearchChips = memo(function ExampleSearchChips({
  accent,
  onSelect,
}: {
  accent: string;
  onSelect: (example: string) => void;
}) {
  return (
    <View style={EXAMPLES_STYLE}>
      {exampleSearches.map((example) => (
        <Chip
          key={example}
          label={example}
          accent={accent}
          onPress={() => onSelect(example)}
        />
      ))}
    </View>
  );
});

interface ActiveSearchResultsProps {
  debouncedSearch: string;
  search: string;
  searchEngine: "Jellyfin" | "Marlin" | "Streamystats";
  kid: boolean;
  accent: string;
  onStatusChange: (query: string, loading: boolean, count: number) => void;
}

function ActiveSearchResults({
  debouncedSearch,
  search,
  searchEngine,
  kid,
  accent,
  onStatusChange,
}: ActiveSearchResultsProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const isOffline = useOfflineMode();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { t } = useTranslation();

  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const marlinServerUrl = useSetting("marlinServerUrl");

  const useJellyfinHints = searchEngine === "Jellyfin";
  const legacySearchEnabled = !useJellyfinHints;

  const searchFn = useCallback(
    ({
      types,
      query,
      signal,
    }: {
      types: BaseItemKind[];
      query: string;
      signal?: AbortSignal;
    }) =>
      runCategorySearch({
        api,
        userId: user?.Id,
        searchEngine,
        streamyStatsServerUrl,
        marlinServerUrl,
        types,
        query,
        signal,
      }),
    [api, user?.Id, searchEngine, streamyStatsServerUrl, marlinServerUrl],
  );

  // Fast 2-query `/Search/Hints` path for Jellyfin (media + people), replacing
  // 5 separate `/Items?searchTerm=` calls while preserving index merging below.
  const {
    data: mediaHints,
    isFetching: hintsMediaFetching,
    isError: hintsMediaError,
    refetch: refetchMediaHints,
  } = useQuery({
    queryKey: ["search", "hints", "media", user?.Id, debouncedSearch],
    queryFn: async ({ signal }) => {
      if (!api) return partitionMediaHints([]);
      try {
        const response = await getSearchApi(api).getSearchHints(
          {
            searchTerm: debouncedSearch,
            userId: user?.Id,
            limit: 40,
            includeItemTypes: [
              BaseItemKind.Movie,
              BaseItemKind.Series,
              BaseItemKind.Episode,
              BaseItemKind.BoxSet,
            ],
            includeMedia: true,
            includePeople: false,
            includeGenres: false,
            includeStudios: false,
            includeArtists: false,
          },
          { signal },
        );
        return partitionMediaHints(response.data.SearchHints ?? [], 10);
      } catch (error) {
        if (isCancellation(error)) return partitionMediaHints([]);
        throw error;
      }
    },
    staleTime: Freshness.default,
    retry: false,
    enabled: useJellyfinHints && Boolean(api),
  });

  const {
    data: peopleHints,
    isFetching: hintsPeopleFetching,
    isError: hintsPeopleError,
    refetch: refetchPeopleHints,
  } = useQuery({
    queryKey: ["search", "hints", "people", user?.Id, debouncedSearch],
    queryFn: async ({ signal }) => {
      if (!api) return [];
      try {
        const response = await getSearchApi(api).getSearchHints(
          {
            searchTerm: debouncedSearch,
            userId: user?.Id,
            limit: 10,
            includeMedia: false,
            includePeople: true,
            includeGenres: false,
            includeStudios: false,
            includeArtists: false,
          },
          { signal },
        );
        return (response.data.SearchHints ?? [])
          .filter((hint) => hint.Type === BaseItemKind.Person)
          .map(searchHintToBaseItemDto);
      } catch (error) {
        if (isCancellation(error)) return [];
        throw error;
      }
    },
    staleTime: Freshness.default,
    retry: false,
    enabled: useJellyfinHints && !kid && Boolean(api),
  });

  // Legacy per-category queries (Streamystats & Marlin search engines only).
  const {
    data: legacyMovies,
    isFetching: l1,
    isError: e1,
    refetch: r1,
  } = useQuery({
    queryKey: ["search", "movies", user?.Id, searchEngine, debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({
        query: debouncedSearch,
        types: ["Movie"],
        signal,
      }),
    staleTime: Freshness.default,
    enabled: legacySearchEnabled,
  });

  const {
    data: legacySeries,
    isFetching: l2,
    isError: e2,
    refetch: r2,
  } = useQuery({
    queryKey: ["search", "series", user?.Id, searchEngine, debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({
        query: debouncedSearch,
        types: ["Series"],
        signal,
      }),
    staleTime: Freshness.default,
    enabled: legacySearchEnabled,
  });

  const {
    data: legacyEpisodes,
    isFetching: l3,
    isError: e3,
    refetch: r3,
  } = useQuery({
    queryKey: ["search", "episodes", user?.Id, searchEngine, debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({
        query: debouncedSearch,
        types: ["Episode"],
        signal,
      }),
    staleTime: Freshness.default,
    enabled: legacySearchEnabled,
  });

  const {
    data: legacyCollections,
    isFetching: l7,
    isError: e7,
    refetch: r7,
  } = useQuery({
    queryKey: [
      "search",
      "collections",
      user?.Id,
      searchEngine,
      debouncedSearch,
    ],
    queryFn: ({ signal }) =>
      searchFn({
        query: debouncedSearch,
        types: ["BoxSet"],
        signal,
      }),
    staleTime: Freshness.default,
    enabled: legacySearchEnabled,
  });

  const {
    data: legacyActors,
    isFetching: l8,
    isError: e8,
    refetch: r8,
  } = useQuery({
    queryKey: ["search", "actors", user?.Id, searchEngine, debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({
        query: debouncedSearch,
        types: ["Person"],
        signal,
      }),
    staleTime: Freshness.default,
    enabled: legacySearchEnabled && !kid,
  });

  // Fuzzy title search, as on WeaselPlex TV (owner, 2026-10-16): the
  // member's own index of titles finds M*A*S*H for "MASH" and MobLand for
  // "mob land", which the server's search misses. One batched request fetches
  // Movie, Series, and BoxSet index matches together with full BaseItemDtos.
  const titleIndex = useTitleIndex(useJellyfinHints);
  const titleMatches = useMemo(
    () =>
      titleIndex && useJellyfinHints
        ? matchTitles(titleIndex.titles, debouncedSearch)
        : undefined,
    [titleIndex, useJellyfinHints, debouncedSearch],
  );
  const { data: batchedIndexed, isFetching: indexedFetching } =
    useBatchedIndexedTitles(titleMatches, useJellyfinHints);

  const serverMovies = useJellyfinHints ? mediaHints?.Movie : legacyMovies;
  const serverSeries = useJellyfinHints ? mediaHints?.Series : legacySeries;
  const serverCollections = useJellyfinHints
    ? mediaHints?.BoxSet
    : legacyCollections;
  const episodes = useJellyfinHints ? mediaHints?.Episode : legacyEpisodes;
  const actors = useJellyfinHints ? peopleHints : legacyActors;

  const movies = useMemo(
    () => mergeSearchResults(batchedIndexed?.Movie, serverMovies),
    [batchedIndexed?.Movie, serverMovies],
  );
  const series = useMemo(
    () => mergeSearchResults(batchedIndexed?.Series, serverSeries),
    [batchedIndexed?.Series, serverSeries],
  );
  const collections = useMemo(
    () => mergeSearchResults(batchedIndexed?.BoxSet, serverCollections),
    [batchedIndexed?.BoxSet, serverCollections],
  );

  const noResults = useMemo(() => {
    return !(
      movies?.length ||
      episodes?.length ||
      series?.length ||
      collections?.length ||
      actors?.length
    );
  }, [episodes, movies, series, collections, actors]);

  const loading = useJellyfinHints
    ? hintsMediaFetching || hintsPeopleFetching || indexedFetching
    : l1 || l2 || l3 || l7 || l8;

  /**
   * Retry handlers for whichever categories failed. Categories resolve
   * independently, so one dead endpoint should cost the user that section and
   * nothing else.
   */
  const failedRetries = useMemo(() => {
    const entries = useJellyfinHints
      ? ([
          [hintsMediaError, refetchMediaHints],
          [hintsPeopleError, refetchPeopleHints],
        ] as const)
      : ([
          [e1, r1],
          [e2, r2],
          [e3, r3],
          [e7, r7],
          [e8, r8],
        ] as const);
    return entries.filter(([isError]) => isError).map(([, retry]) => retry);
  }, [
    useJellyfinHints,
    hintsMediaError,
    refetchMediaHints,
    hintsPeopleError,
    refetchPeopleHints,
    e1,
    r1,
    e2,
    r2,
    e3,
    r3,
    e7,
    r7,
    e8,
    r8,
  ]);

  const showInitialSkeleton = loading && noResults;

  const handleActorPressIn = useCallback(
    (item: BaseItemDto) => {
      if (
        isOffline ||
        kid ||
        user?.Policy?.MaxParentalRating != null ||
        !onlineManager.isOnline()
      ) {
        return;
      }
      void prefetchItemRoute(queryClient, api, user, item, {
        isOffline: false,
        isTV: false,
      });
    },
    [api, isOffline, kid, queryClient, user],
  );

  const handleActorPress = useCallback(
    (item: BaseItemDto) => {
      const personId = item.Id;
      if (!personId) return;
      markNavStart("person", personId);
      const card = isOffline ? undefined : holdTappedPerson(item);
      if (!isOffline) {
        void prefetchItemRoute(queryClient, api, user, item, {
          isOffline,
          isTV: false,
        });
      }
      router.push({
        pathname: "/persons/[personId]",
        params: card ? { personId, card } : { personId },
      } as any);
      if (!isOffline && api) {
        const heroUri = personHeroUri(api, item);
        if (heroUri) {
          void prefetchServerImage(heroUri, api.basePath).catch(
            () => undefined,
          );
        }
      }
    },
    [api, isOffline, queryClient, router, user],
  );

  const renderMovieResult = useCallback(
    (item: BaseItemDto) => (
      <TouchableItemRouter item={item} style={POSTER_CARD_STYLE}>
        <MoviePoster item={item} size='small' />
        <ItemCardText item={item} />
      </TouchableItemRouter>
    ),
    [],
  );

  const renderSeriesResult = useCallback(
    (item: BaseItemDto) => (
      <TouchableItemRouter item={item} style={POSTER_CARD_STYLE}>
        <SeriesPoster item={item} size='small' />
        <ItemCardText item={item} />
      </TouchableItemRouter>
    ),
    [],
  );

  const renderEpisodeResult = useCallback(
    (item: BaseItemDto) => (
      <TouchableItemRouter item={item} style={EPISODE_CARD_STYLE}>
        <ContinueWatchingPoster item={item} size='small' />
        <ItemCardText item={item} />
      </TouchableItemRouter>
    ),
    [],
  );

  const renderCollectionResult = useCallback(
    (item: BaseItemDto) => (
      <TouchableItemRouter item={item} style={POSTER_CARD_STYLE}>
        <MoviePoster item={item} size='small' badge={null} />
        <ItemCardText item={item} />
      </TouchableItemRouter>
    ),
    [],
  );

  const renderActorResult = useCallback(
    (item: BaseItemDto) => (
      <PersonAvatar
        person={item as BaseItemPerson}
        onPressIn={() => handleActorPressIn(item)}
        onPress={() => handleActorPress(item)}
      />
    ),
    [handleActorPress, handleActorPressIn],
  );

  const resultCount =
    (movies?.length ?? 0) +
    (series?.length ?? 0) +
    (episodes?.length ?? 0) +
    (collections?.length ?? 0) +
    (actors?.length ?? 0);

  const searchQueryMatches =
    debouncedSearch.length > 0 && debouncedSearch === search.trim();
  useNavTimingStage(
    "search-query",
    debouncedSearch || undefined,
    "content",
    searchQueryMatches && resultCount > 0,
  );
  useNavTimingStage(
    "search-query",
    debouncedSearch || undefined,
    "full",
    searchQueryMatches && !loading,
  );

  useSearchResultPrefetch({
    searchQueryMatches,
    loading,
    movies,
    series,
    episodes,
    actors,
  });

  useEffect(() => {
    onStatusChange(debouncedSearch, loading, resultCount);
  }, [debouncedSearch, loading, resultCount, onStatusChange]);

  return (
    <>
      <View style={SKELETON_WRAPPER_STYLE}>
        <LoadingSkeleton isLoading={showInitialSkeleton} />
      </View>

      <View>
        <SearchItemWrapper
          header={t("search.movies")}
          accent={NeonBoard.movie}
          items={movies}
          renderItem={renderMovieResult}
        />
        <SearchItemWrapper
          items={series}
          header={t("search.series")}
          accent={NeonBoard.show}
          renderItem={renderSeriesResult}
        />
        <SearchItemWrapper
          items={episodes}
          header={t("search.episodes")}
          accent={NeonBoard.show}
          renderItem={renderEpisodeResult}
        />
        <SearchItemWrapper
          items={collections}
          header={t("search.collections")}
          accent={accent}
          renderItem={renderCollectionResult}
        />
        <SearchItemWrapper
          items={actors}
          header={t("search.actors")}
          accent={accent}
          renderItem={renderActorResult}
        />
      </View>

      {failedRetries.length > 0 && (
        <View style={RETRY_STYLE}>
          <Text variant='meta' muted>
            {t("search.some_categories_failed")}
          </Text>
          <Button
            variant='border'
            onPress={() => {
              for (const retry of failedRetries) retry();
            }}
          >
            {t("home.retry")}
          </Button>
        </View>
      )}

      {!loading && noResults && failedRetries.length === 0 ? (
        <SearchEmpty query={debouncedSearch} />
      ) : null}
    </>
  );
}

function MobileSearchPage() {
  const params = useLocalSearchParams();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const user = useAtomValue(userAtom);
  const kid = isPhoneKid(user);

  const { t } = useTranslation();

  const { q } = params as { q?: string };

  const [search, setSearch] = useState<string>("");

  const {
    query: debouncedSearch,
    submit: submitSearch,
    submitImmediate,
  } = useSearchQuery(search, {
    delay: 250,
    // A one-letter route search is an explicit request, like Search.
    minimumLength: q?.trim().length === 1 && search.trim() === q.trim() ? 1 : 2,
  });

  const accent = sectionAccent("search");
  useSetPageAccent(accent);

  const configuredSearchEngine = useSetting("searchEngine");
  const searchEngine = kid ? "Jellyfin" : configuredSearchEngine || "Jellyfin";

  useEffect(() => {
    if (q && q.length > 0) {
      setSearch(q);
      submitImmediate(q);
    }
  }, [q, submitImmediate]);

  // The phone search strip (`SearchField`) under the page head.
  const searchFieldRef = useRef<TextInput>(null);

  const onChangeSearch = useCallback(
    (text: string) => {
      if (q && text !== q) router.setParams({ q: "" });
      setSearch(text);
    },
    [q, router],
  );

  const onSubmitEditing = useCallback(() => {
    const trimmed = search.trim();
    if (trimmed) markNavStart("search-query", trimmed);
    submitSearch();
  }, [search, submitSearch]);

  const handleSelectExample = useCallback(
    (example: string) => {
      markNavStart("search-query", example);
      setSearch(example);
      submitImmediate(example);
    },
    [submitImmediate],
  );

  useEffect(() => {
    const unsubscribe = eventBus.on("searchTabPressed", () => {
      if (!searchFieldRef.current) {
        return;
      }
      searchFieldRef.current?.focus();
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const [searchStatus, setSearchStatus] = useState<{
    query: string;
    loading: boolean;
    count: number;
  }>({ query: "", loading: false, count: 0 });

  const handleStatusChange = useCallback(
    (query: string, loading: boolean, count: number) => {
      setSearchStatus((prev) =>
        prev.query === query && prev.loading === loading && prev.count === count
          ? prev
          : { query, loading, count },
      );
    },
    [],
  );

  const isSearching = debouncedSearch.length > 0;
  const activeStatus =
    isSearching && searchStatus.query === debouncedSearch ? searchStatus : null;
  const showLoadingLine = isSearching && (activeStatus?.loading ?? false);
  const showCount =
    isSearching && activeStatus !== null && !activeStatus.loading;

  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left,
      paddingRight: insets.right,
      paddingBottom: 60,
    }),
    [insets.left, insets.right],
  );

  return (
    <View style={STAGE_STYLE}>
      <SearchTabTimingProbe />
      <TitleIndexHydrator enabled={searchEngine === "Jellyfin" && !kid} />
      {showLoadingLine && <LoadingLine accent={accent} active />}
      <ScrollView
        keyboardDismissMode='on-drag'
        keyboardShouldPersistTaps='handled'
        contentInsetAdjustmentBehavior='automatic'
        stickyHeaderIndices={[1]}
        contentContainerStyle={contentContainerStyle}
      >
        <PageHead
          eyebrow={t("search.library_eyebrow")}
          title={t("tabs.search")}
          accent={accent}
          trailing={
            showCount
              ? t("search.n_results", { count: activeStatus.count })
              : undefined
          }
        />
        <SearchField
          ref={searchFieldRef}
          value={search}
          onChangeText={onChangeSearch}
          onSubmitEditing={onSubmitEditing}
          placeholder={t("search.search")}
          accent={accent}
        />

        {isSearching ? (
          <ActiveSearchResults
            debouncedSearch={debouncedSearch}
            search={search}
            searchEngine={searchEngine}
            kid={kid}
            accent={accent}
            onStatusChange={handleStatusChange}
          />
        ) : !kid ? (
          <ExampleSearchChips accent={accent} onSelect={handleSelectExample} />
        ) : null}
      </ScrollView>
    </View>
  );
}

function TVSearchPageContainer() {
  const params = useLocalSearchParams();
  const router = useRouter();
  const { showItemActions } = useTVItemActionModal();
  const segments = useSegments();
  const from = (segments as string[])[2] || "(search)";

  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { jellyseerrApi } = useJellyseerr();

  const { q } = params as { q?: string };

  const [searchType, setSearchType] = useState<SearchType>("Library");
  const [search, setSearch] = useState<string>("");

  const { query: debouncedSearch } = useSearchQuery(search, undefined);

  const configuredSearchEngine = useSetting("searchEngine");
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const marlinServerUrl = useSetting("marlinServerUrl");

  const searchEngine = configuredSearchEngine || "Jellyfin";

  useEffect(() => {
    if (q && q.length > 0) {
      setSearch(q);
    }
  }, [q]);

  const searchFn = useCallback(
    ({
      types,
      query,
      signal,
    }: {
      types: BaseItemKind[];
      query: string;
      signal?: AbortSignal;
    }) =>
      runCategorySearch({
        api,
        userId: user?.Id,
        searchEngine,
        streamyStatsServerUrl,
        marlinServerUrl,
        types,
        query,
        signal,
      }),
    [api, user?.Id, searchEngine, streamyStatsServerUrl, marlinServerUrl],
  );

  const librarySearchEnabled = searchType === "Library" && !!debouncedSearch;

  const { data: serverMovies, isFetching: l1 } = useQuery({
    queryKey: ["search", "movies", debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({ query: debouncedSearch, types: ["Movie"], signal }),
    enabled: librarySearchEnabled,
  });

  const { data: serverSeries, isFetching: l2 } = useQuery({
    queryKey: ["search", "series", debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({ query: debouncedSearch, types: ["Series"], signal }),
    enabled: librarySearchEnabled,
  });

  const { data: episodes, isFetching: l3 } = useQuery({
    queryKey: ["search", "episodes", debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({ query: debouncedSearch, types: ["Episode"], signal }),
    enabled: librarySearchEnabled,
  });

  const { data: serverCollections, isFetching: l7 } = useQuery({
    queryKey: ["search", "collections", debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({ query: debouncedSearch, types: ["BoxSet"], signal }),
    enabled: librarySearchEnabled,
  });

  const titleIndex = useTitleIndex(searchEngine === "Jellyfin");
  const titleMatches = useMemo(
    () =>
      titleIndex && librarySearchEnabled && searchEngine === "Jellyfin"
        ? matchTitles(titleIndex.titles, debouncedSearch)
        : undefined,
    [titleIndex, librarySearchEnabled, searchEngine, debouncedSearch],
  );
  const { data: indexedMovies, isFetching: i1 } = useIndexedTitles(
    "movies",
    titleMatches?.Movie,
    librarySearchEnabled,
  );
  const { data: indexedSeries, isFetching: i2 } = useIndexedTitles(
    "series",
    titleMatches?.Series,
    librarySearchEnabled,
  );
  const { data: indexedCollections, isFetching: i7 } = useIndexedTitles(
    "collections",
    titleMatches?.BoxSet,
    librarySearchEnabled,
  );
  const movies = useMemo(
    () => mergeSearchResults(indexedMovies, serverMovies),
    [indexedMovies, serverMovies],
  );
  const series = useMemo(
    () => mergeSearchResults(indexedSeries, serverSeries),
    [indexedSeries, serverSeries],
  );
  const collections = useMemo(
    () => mergeSearchResults(indexedCollections, serverCollections),
    [indexedCollections, serverCollections],
  );

  const { data: actors, isFetching: l8 } = useQuery({
    queryKey: ["search", "actors", debouncedSearch],
    queryFn: ({ signal }) =>
      searchFn({ query: debouncedSearch, types: ["Person"], signal }),
    enabled: librarySearchEnabled,
  });

  const noResults = useMemo(() => {
    return !(
      movies?.length ||
      episodes?.length ||
      series?.length ||
      collections?.length ||
      actors?.length
    );
  }, [episodes, movies, series, collections, actors]);

  const loading = l1 || l2 || l3 || l7 || l8 || i1 || i2 || i7;

  const handleItemPress = useCallback(
    (item: BaseItemDto) => {
      const navigation = getItemNavigation(item, from);
      router.push(navigation as any);
    },
    [from, router],
  );

  // Jellyseerr search for TV
  const { data: jellyseerrTVResults, isFetching: jellyseerrTVLoading } =
    useQuery({
      queryKey: ["search", "jellyseerr", "tv", debouncedSearch],
      queryFn: async ({ signal }) => {
        const params = {
          query: debouncedSearch,
        };
        return await Promise.all([
          jellyseerrApi?.search({ ...params, page: 1 }, signal),
          jellyseerrApi?.search({ ...params, page: 2 }, signal),
          jellyseerrApi?.search({ ...params, page: 3 }, signal),
          jellyseerrApi?.search({ ...params, page: 4 }, signal),
        ]).then((all) =>
          uniqBy(
            all.flatMap((v) => v?.results || []),
            "id",
          ),
        );
      },
      enabled:
        !!jellyseerrApi &&
        searchType === "Discover" &&
        debouncedSearch.length > 0,
    });

  const jellyseerrMovieResults = useMemo(
    () =>
      orderBy(
        jellyseerrTVResults?.filter(
          (r) => r.mediaType === MediaType.MOVIE,
        ) as MovieResult[],
        [(m) => m?.title?.toLowerCase() === debouncedSearch.toLowerCase()],
        "desc",
      ),
    [jellyseerrTVResults, debouncedSearch],
  );

  const jellyseerrTvResults = useMemo(
    () =>
      orderBy(
        jellyseerrTVResults?.filter(
          (r) => r.mediaType === MediaType.TV,
        ) as TvResult[],
        [(t) => t?.name?.toLowerCase() === debouncedSearch.toLowerCase()],
        "desc",
      ),
    [jellyseerrTVResults, debouncedSearch],
  );

  const jellyseerrPersonResults = useMemo(
    () =>
      orderBy(
        jellyseerrTVResults?.filter(
          (r) => r.mediaType === "person",
        ) as PersonResult[],
        [(p) => p?.name?.toLowerCase() === debouncedSearch.toLowerCase()],
        "desc",
      ),
    [jellyseerrTVResults, debouncedSearch],
  );

  const jellyseerrTVNoResults = useMemo(() => {
    return (
      !jellyseerrMovieResults?.length &&
      !jellyseerrTvResults?.length &&
      !jellyseerrPersonResults?.length
    );
  }, [jellyseerrMovieResults, jellyseerrTvResults, jellyseerrPersonResults]);

  const { data: discoverSliders } = useQuery({
    queryKey: ["search", "jellyseerr", "discoverSettings", "tv"],
    queryFn: async () => jellyseerrApi?.discoverSettings(),
    enabled:
      !!jellyseerrApi &&
      searchType === "Discover" &&
      debouncedSearch.length === 0,
  });

  const handleJellyseerrMoviePress = useCallback(
    (item: MovieResult) => {
      router.push({
        pathname: "/(auth)/(tabs)/(search)/jellyseerr/page",
        params: {
          mediaTitle: item.title,
          releaseYear: String(new Date(item.releaseDate || "").getFullYear()),
          canRequest: "true",
          posterSrc: jellyseerrApi?.imageProxy(item.posterPath) || "",
          mediaType: MediaType.MOVIE,
          id: String(item.id),
          backdropPath: item.backdropPath || "",
          overview: item.overview || "",
        },
      });
    },
    [router, jellyseerrApi],
  );

  const handleJellyseerrTvPress = useCallback(
    (item: TvResult) => {
      router.push({
        pathname: "/(auth)/(tabs)/(search)/jellyseerr/page",
        params: {
          mediaTitle: item.name,
          releaseYear: String(new Date(item.firstAirDate || "").getFullYear()),
          canRequest: "true",
          posterSrc: jellyseerrApi?.imageProxy(item.posterPath) || "",
          mediaType: MediaType.TV,
          id: String(item.id),
          backdropPath: item.backdropPath || "",
          overview: item.overview || "",
        },
      });
    },
    [router, jellyseerrApi],
  );

  const handleJellyseerrPersonPress = useCallback(
    (item: PersonResult) => {
      router.push(`/(auth)/jellyseerr/person/${item.id}` as any);
    },
    [router],
  );

  return (
    <TVSearchPage
      search={search}
      setSearch={setSearch}
      debouncedSearch={debouncedSearch}
      movies={movies}
      series={series}
      episodes={episodes}
      collections={collections}
      actors={actors}
      loading={loading}
      noResults={noResults}
      onItemPress={handleItemPress}
      onItemLongPress={showItemActions}
      searchType={searchType}
      setSearchType={setSearchType}
      showDiscover={!!jellyseerrApi}
      jellyseerrMovies={jellyseerrMovieResults}
      jellyseerrTv={jellyseerrTvResults}
      jellyseerrPersons={jellyseerrPersonResults}
      jellyseerrLoading={jellyseerrTVLoading}
      jellyseerrNoResults={jellyseerrTVNoResults}
      onJellyseerrMoviePress={handleJellyseerrMoviePress}
      onJellyseerrTvPress={handleJellyseerrTvPress}
      onJellyseerrPersonPress={handleJellyseerrPersonPress}
      discoverSliders={discoverSliders}
    />
  );
}

/** "No results found for" + the query in the page accent, centred on the stage. */
export const SearchEmpty: React.FC<{ query: string }> = ({ query }) => {
  const { t } = useTranslation();
  const accent = usePageAccent();
  return (
    <View style={{ alignItems: "center", paddingTop: 24 }}>
      <Text variant='section'>{t("search.no_results_found_for")}</Text>
      <Text variant='meta' accent={accent} style={{ marginTop: 4 }}>
        "{query}"
      </Text>
    </View>
  );
};
