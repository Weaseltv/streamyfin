import {
  onlineManager,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useAtomValue, useStore } from "jotai";
import orderBy from "lodash/orderBy";
import type React from "react";
import { memo, useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, TouchableOpacity, View, type ViewProps } from "react-native";
import { Button } from "@/components/Button";
import { LoadingLine } from "@/components/common/LoadingLine";
import { Image } from "@/components/common/ServerImage";
import { WeaselSeerrConnectState } from "@/components/jellyseerr/WeaselSeerrConnectState";
import { NeonBoard, sectionAccent } from "@/constants/Colors";
import useRouter from "@/hooks/useAppRouter";
import { hasAnyCustomHeadersAtom } from "@/hooks/useHeadersForUrl";
import {
  jellyseerrApiAtom,
  jellyseerrUserAtom,
  SEERR_IMAGE_SIZES,
  useJellyseerrImageProxy,
} from "@/hooks/useJellyseerr";
import { useTitleProgress } from "@/hooks/useTitleProgress";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import {
  getHeadersForUrl,
  optionsWithOptionalHeaders,
} from "@/utils/customHeaders";
import { MediaType } from "@/utils/jellyseerr/server/constants/media";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type {
  MovieResult,
  PersonResult,
  TvResult,
} from "@/utils/jellyseerr/server/models/Search";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import { markNavTap } from "@/utils/navTiming";
import { prefetchJellyseerrPerson } from "@/utils/prefetchItemRoute";
import {
  jellyseerrDetailQueryKey,
  pickJellyseerrWarmTargets,
  prefetchJellyseerrDetail,
} from "@/utils/query/jellyseerrDetail";
import {
  requestSearchOptions,
  requestSearchResults,
} from "@/utils/requestSearch";
import { holdTappedSeerrPerson } from "@/utils/tappedSeerrCard";
import { useReactNavigationQuery } from "@/utils/useReactNavigationQuery";
import { Text } from "../common/Text";
import JellyseerrPoster from "../posters/JellyseerrPoster";
import { LoadingSkeleton } from "../search/LoadingSkeleton";
import { SearchItemWrapper } from "../search/SearchItemWrapper";

interface Props extends ViewProps {
  searchQuery: string;
  sortType?: JellyseerrSearchSort;
  order?: "asc" | "desc";
  /** Only show one media type's results (the Movies · Series chips). */
  mediaTypeFilter?: MediaType.MOVIE | MediaType.TV;
  /**
   * Render the Jellyseerr discover sliders (recent requests, trending, popular)
   * when nothing has been typed. WeaselPlex phone turns this off: the Requests
   * tab is a search box, not a browse page, so the empty state is a hint and no
   * discover requests are made at all.
   */
  showDiscover?: boolean;
}

export enum JellyseerrSearchSort {
  DEFAULT = 0,
  VOTE_COUNT_AND_AVERAGE = 1,
  POPULARITY = 2,
}

type DiscoverComponent =
  typeof import("@/components/jellyseerr/discover/Discover").default;
let cachedDiscover: DiscoverComponent | null = null;
function getDiscover(): DiscoverComponent {
  if (!cachedDiscover) {
    cachedDiscover =
      require("@/components/jellyseerr/discover/Discover").default;
  }
  return cachedDiscover!;
}

const AVATAR = 56;
const ACCENT = sectionAccent("requests");
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;
const EMPTY_PROGRESS_ITEMS: readonly (MovieResult | TvResult)[] = [];
const DISCOVER_WRAP_STYLE = { paddingTop: 4 } as const;
const HINT_WRAP_STYLE = { paddingHorizontal: 32, paddingTop: 24 } as const;
const CENTER_TEXT_STYLE = { textAlign: "center" } as const;
const SKELETON_WRAP_STYLE = { marginTop: 4 } as const;
const EMPTY_WRAP_STYLE = { alignItems: "center", paddingTop: 24 } as const;
const EMPTY_QUERY_STYLE = { marginTop: 4 } as const;
const ERROR_WRAP_STYLE = { padding: 16, gap: 12 } as const;
const LOAD_MORE_STYLE = { margin: 16 } as const;
const AVATAR_TOUCH_STYLE = { width: 84, alignItems: "center" } as const;
const AVATAR_CIRCLE_STYLE = {
  width: AVATAR,
  height: AVATAR,
  borderRadius: AVATAR / 2,
  overflow: "hidden",
  backgroundColor: NeonBoard.card2,
  borderWidth: 1,
  borderColor: NeonBoard.line2,
  alignItems: "center",
  justifyContent: "center",
} as const;
const AVATAR_IMAGE_STYLE = { width: AVATAR, height: AVATAR } as const;
const AVATAR_NAME_STYLE = {
  marginTop: 6,
  fontSize: 12,
  textAlign: "center",
} as const;

const initials = (name?: string | null) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

/** A Seerr person: the round 56 avatar, name underneath. */
const JellyseerrPersonAvatar: React.FC<{ person: PersonResult }> = memo(
  function JellyseerrPersonAvatar({ person }) {
    const imageProxy = useJellyseerrImageProxy();
    const router = useRouter();
    const from = useItemNavigationOrigin();
    const queryClient = useQueryClient();
    const store = useStore();
    const url = useMemo(
      () =>
        person.profilePath
          ? imageProxy?.(
              person.profilePath,
              SEERR_IMAGE_SIZES.portrait.filter,
              SEERR_IMAGE_SIZES.portrait.width,
            )
          : undefined,
      [imageProxy, person.profilePath],
    );

    const handlePressIn = useCallback(() => {
      if (Platform.isTV || !onlineManager.isOnline()) return;
      void prefetchJellyseerrPerson(
        queryClient,
        store.get(jellyseerrApiAtom),
        String(person.id),
      );
    }, [person.id, queryClient, store]);

    const handlePress = useCallback(() => {
      if (!Platform.isTV && onlineManager.isOnline()) {
        void prefetchJellyseerrPerson(
          queryClient,
          store.get(jellyseerrApiAtom),
          String(person.id),
        );
      }
      const card =
        !Platform.isTV && onlineManager.isOnline()
          ? holdTappedSeerrPerson({
              id: Number(person.id),
              name: person.name,
              profilePath: person.profilePath,
              posterSrc: url,
            })
          : undefined;
      markNavTap({
        pathname: "/jellyseerr/person/[personId]",
        params: { personId: String(person.id) },
      });
      router.push({
        pathname:
          `/(auth)/(tabs)/${from}/jellyseerr/person/[personId]` as never,
        params: {
          personId: String(person.id),
          ...(card ? { card } : {}),
        } as never,
      });
    }, [
      from,
      person.id,
      person.name,
      person.profilePath,
      queryClient,
      router,
      store,
      url,
    ]);

    return (
      <TouchableOpacity
        delayPressIn={80}
        onPressIn={handlePressIn}
        onPress={handlePress}
        style={AVATAR_TOUCH_STYLE}
      >
        <View style={AVATAR_CIRCLE_STYLE}>
          {person.profilePath && url ? (
            <Image
              id={person.id.toString()}
              recyclingKey={url}
              transition={0}
              decodeFormat={ANDROID_DECODE_FORMAT}
              source={{ uri: url }}
              style={AVATAR_IMAGE_STYLE}
              contentFit='cover'
            />
          ) : (
            <Text variant='tally' muted>
              {initials(person.name)}
            </Text>
          )}
        </View>
        <Text variant='cardTitle' numberOfLines={1} style={AVATAR_NAME_STYLE}>
          {person.name}
        </Text>
      </TouchableOpacity>
    );
  },
);

export const JellyserrIndexPage: React.FC<Props> = memo(
  function JellyserrIndexPage({
    searchQuery,
    sortType,
    order,
    mediaTypeFilter,
    showDiscover = true,
  }) {
    const jellyseerrApi = useAtomValue(jellyseerrApiAtom);
    const jellyseerrUser = useAtomValue(jellyseerrUserAtom);
    const isFocused = useIsFocused();
    const queryClient = useQueryClient();
    const store = useStore();
    const { t } = useTranslation();

    const {
      data: jellyseerrDiscoverSettings,
      isFetching: f1,
      isLoading: l1,
    } = useReactNavigationQuery({
      queryKey: ["search", "jellyseerr", "discoverSettings", searchQuery],
      queryFn: async () => jellyseerrApi?.discoverSettings(),
      enabled: !!jellyseerrApi && showDiscover && searchQuery.length === 0,
    });

    const {
      data,
      isFetching: f2,
      isLoading: l2,
      isError,
      isFetchNextPageError,
      hasNextPage,
      fetchNextPage,
      refetch,
    } = useInfiniteQuery(
      requestSearchOptions(
        jellyseerrApi?.axios,
        searchQuery,
        jellyseerrUser?.id,
      ),
    );
    const jellyseerrResults = useMemo(
      () => requestSearchResults(data?.pages),
      [data?.pages],
    );

    const loading = f1 || f2 || l1 || l2;

    const sortingType = useMemo(() => {
      if (!sortType) return;
      switch (Number(JellyseerrSearchSort[sortType])) {
        case JellyseerrSearchSort.VOTE_COUNT_AND_AVERAGE:
          return ["voteCount", "voteAverage"];
        case JellyseerrSearchSort.POPULARITY:
          return ["voteCount", "popularity"];
        default:
          return undefined;
      }
    }, [sortType, order]);

    const jellyseerrMovieResults = useMemo(
      () =>
        orderBy(
          jellyseerrResults?.filter(
            (r) => r.mediaType === MediaType.MOVIE,
          ) as MovieResult[],
          sortingType || [
            (m) => m.title.toLowerCase() === searchQuery.toLowerCase(),
          ],
          order || "desc",
        ),
      [jellyseerrResults, sortingType, order, searchQuery],
    );

    const jellyseerrTvResults = useMemo(
      () =>
        orderBy(
          jellyseerrResults?.filter(
            (r) => r.mediaType === MediaType.TV,
          ) as TvResult[],
          sortingType || [
            (t) => t.name.toLowerCase() === searchQuery.toLowerCase(),
          ],
          order || "desc",
        ),
      [jellyseerrResults, sortingType, order, searchQuery],
    );

    const jellyseerrPersonResults = useMemo(
      () =>
        orderBy(
          jellyseerrResults?.filter(
            (r) => r.mediaType === "person",
          ) as PersonResult[],
          sortingType || [
            (p) => p.name.toLowerCase() === searchQuery.toLowerCase(),
          ],
          order || "desc",
        ),
      [jellyseerrResults, sortingType, order, searchQuery],
    );

    const showMovies = mediaTypeFilter !== MediaType.TV;
    const showTv = mediaTypeFilter !== MediaType.MOVIE;
    const showPeople = mediaTypeFilter === undefined;

    const warmTargets = useMemo(
      () =>
        pickJellyseerrWarmTargets(
          showMovies ? jellyseerrMovieResults : [],
          showTv ? jellyseerrTvResults : [],
          4,
        ),
      [showMovies, jellyseerrMovieResults, showTv, jellyseerrTvResults],
    );

    // Bounded top-4 detail warmer for settled mobile search results.
    // Gated strictly on adult confirmed `jellyseerrApi` (Plan 5.3 Rule 8).
    // Starts at 50ms directly without waiting on InteractionManager so Android's
    // keyboard-dismiss animation after submitting Search does not stall warming.
    useEffect(() => {
      if (
        Platform.isTV ||
        !isFocused ||
        !onlineManager.isOnline() ||
        !jellyseerrApi ||
        searchQuery.trim().length < 2 ||
        l2 ||
        f2 ||
        isError ||
        warmTargets.length === 0
      ) {
        return;
      }

      let cancelled = false;

      const timer = setTimeout(() => {
        if (cancelled || !onlineManager.isOnline()) return;
        let nextIndex = 0;
        const worker = async () => {
          while (!cancelled && nextIndex < warmTargets.length) {
            const target = warmTargets[nextIndex++];
            if (!target || !onlineManager.isOnline()) return;
            // Never abort an already-in-flight prefetchQuery on blur/tap so
            // tapping a result mid-warm adopts the in-flight promise seamlessly.
            try {
              await prefetchJellyseerrDetail(
                queryClient,
                jellyseerrApi,
                target.mediaType,
                target.id,
                { isTV: false },
              );
            } catch {
              // Best-effort idle detail warm.
            }
          }
        };
        const workerCount = Math.min(2, warmTargets.length);
        const workers: Promise<void>[] = [];
        for (let i = 0; i < workerCount; i++) {
          workers.push(worker());
        }
        // Once JSON details settle, opportunistically warm the top-2 hero
        // backdrops into memory-disk cache without blocking detail fetches.
        void Promise.all(workers).then(() => {
          if (cancelled || !onlineManager.isOnline()) return;
          const hasCustomHeaders = store.get(hasAnyCustomHeadersAtom);
          for (const target of warmTargets.slice(0, 2)) {
            const detail = queryClient.getQueryData<MovieDetails | TvDetails>(
              jellyseerrDetailQueryKey(target.mediaType, target.id),
            );
            if (!detail?.backdropPath) continue;
            const backdropUri = jellyseerrApi.imageProxy(
              detail.backdropPath,
              SEERR_IMAGE_SIZES.backdrop.filter,
              SEERR_IMAGE_SIZES.backdrop.width,
            );
            const headers = hasCustomHeaders
              ? getHeadersForUrl(backdropUri, {
                  jellyseerrBaseUrl: jellyseerrApi.axios.defaults.baseURL,
                })
              : undefined;
            void Image.prefetch(
              backdropUri,
              optionsWithOptionalHeaders(
                { cachePolicy: "memory-disk" as const },
                headers,
              ),
            ).catch(() => undefined);
          }
        });
      }, 50);

      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [
      isFocused,
      jellyseerrApi,
      searchQuery,
      l2,
      f2,
      isError,
      warmTargets,
      queryClient,
      store,
    ]);

    const progressItems = useMemo(
      () =>
        searchQuery.length
          ? [
              ...(showMovies ? jellyseerrMovieResults : []),
              ...(showTv ? jellyseerrTvResults : []),
            ]
          : EMPTY_PROGRESS_ITEMS,
      [
        searchQuery.length,
        showMovies,
        jellyseerrMovieResults,
        showTv,
        jellyseerrTvResults,
      ],
    );
    const progressFor = useTitleProgress(progressItems);

    const renderMovieItem = useCallback(
      (item: MovieResult) => (
        <JellyseerrPoster progress={progressFor(item)} item={item} />
      ),
      [progressFor],
    );
    const renderTvItem = useCallback(
      (item: TvResult) => (
        <JellyseerrPoster progress={progressFor(item)} item={item} />
      ),
      [progressFor],
    );
    const renderPersonItem = useCallback(
      (item: PersonResult) => <JellyseerrPersonAvatar person={item} />,
      [],
    );

    const noResults =
      !(showMovies && jellyseerrMovieResults?.length) &&
      !(showTv && jellyseerrTvResults?.length) &&
      !(showPeople && jellyseerrPersonResults?.length);

    // WeaselPlex: no Seerr session yet. Say why and offer a retry instead of a
    // search hint that can never produce results.
    if (!jellyseerrApi) return <WeaselSeerrConnectState accent={ACCENT} />;

    if (!searchQuery.length) {
      if (showDiscover) {
        const Discover = getDiscover();
        return (
          <View style={DISCOVER_WRAP_STYLE}>
            <LoadingLine active={loading} />
            <Discover sliders={jellyseerrDiscoverSettings} />
          </View>
        );
      }
      return (
        <View style={HINT_WRAP_STYLE}>
          <Text variant='body' muted style={CENTER_TEXT_STYLE}>
            {t("search.requests_hint")}
          </Text>
        </View>
      );
    }

    return (
      <View>
        <LoadingLine active={loading} />
        <View style={SKELETON_WRAP_STYLE}>
          <LoadingSkeleton isLoading={l2} />
        </View>

        {noResults && !loading && !isError && !hasNextPage && (
          <View style={EMPTY_WRAP_STYLE}>
            <Text variant='section'>{t("search.no_results_found_for")}</Text>
            <Text variant='meta' accent={ACCENT} style={EMPTY_QUERY_STYLE}>
              "{searchQuery}"
            </Text>
          </View>
        )}

        <View>
          {showMovies && (
            <SearchItemWrapper
              header={t("search.request_movies")}
              accent={ACCENT}
              items={jellyseerrMovieResults}
              renderItem={renderMovieItem}
            />
          )}
          {showTv && (
            <SearchItemWrapper
              header={t("search.request_series")}
              accent={ACCENT}
              items={jellyseerrTvResults}
              renderItem={renderTvItem}
            />
          )}
          {showPeople && (
            <SearchItemWrapper
              header={t("search.actors")}
              accent={ACCENT}
              items={jellyseerrPersonResults}
              renderItem={renderPersonItem}
            />
          )}
        </View>
        {isError && (
          <View style={ERROR_WRAP_STYLE}>
            <Text variant='body' muted style={CENTER_TEXT_STYLE}>
              {t("search.request_search_failed")}
            </Text>
            <Button
              accent={ACCENT}
              variant='border'
              loading={f2}
              onPress={() =>
                isFetchNextPageError ? fetchNextPage() : refetch()
              }
            >
              {t("home.retry")}
            </Button>
          </View>
        )}
        {hasNextPage && !isError && (
          <Button
            accent={ACCENT}
            variant='border'
            style={LOAD_MORE_STYLE}
            loading={f2}
            onPress={() => fetchNextPage()}
          >
            {t("search.load_more")}
          </Button>
        )}
      </View>
    );
  },
);
