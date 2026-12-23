import { Ionicons } from "@expo/vector-icons";
import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  getItemsApi,
  getTvShowsApi,
  getUserLibraryApi,
} from "@jellyfin/sdk/lib/utils/api";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  onlineManager,
  type QueryFunction,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useIsFocused, useNavigation } from "expo-router";
import { useAtomValue, useSetAtom } from "jotai";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dimensions,
  InteractionManager,
  Platform,
  RefreshControl,
  ScrollView,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/Button";
import { LoadingLine } from "@/components/common/LoadingLine";
import { OfflineNotice } from "@/components/common/OfflineNotice";
import { SectionHeader } from "@/components/common/SectionHeader";
import { Text } from "@/components/common/Text";
import { TouchableItemRouter } from "@/components/common/TouchableItemRouter";
import { HomeRowScrollView } from "@/components/home/HomeRowScrollView";
import { InfiniteScrollingCollectionList } from "@/components/home/InfiniteScrollingCollectionList";
import { ItemCard, RAIL_GAP, railCardWidth } from "@/components/home/ItemCard";
import { KidHome } from "@/components/home/KidHome";
import { LargeMovieCarousel } from "@/components/home/LargeMovieCarousel";
import { ScrollingCollectionList } from "@/components/home/ScrollingCollectionList";
import { StreamingServicesRow } from "@/components/home/StreamingServicesRow";
import { StreamystatsPromotedWatchlists } from "@/components/home/StreamystatsPromotedWatchlists";
import { StreamystatsRecommendations } from "@/components/home/StreamystatsRecommendations";
import { ItemCardText } from "@/components/ItemCardText";
import { MediaListSection } from "@/components/medialists/MediaListSection";
import { libraryAccent, NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import { hasDownloadsAtom } from "@/hooks/useDownloadedItem";
import { useHomeIdlePrefetch } from "@/hooks/useHomeIdlePrefetch";
import { useManualRefresh } from "@/hooks/useManualRefresh";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import { clearNewEpisodeCountCache } from "@/hooks/useNewEpisodeCount";
import { useRefreshLibraryOnFocus } from "@/hooks/useRefreshLibraryOnFocus";
import {
  useInvalidatePlaybackProgressCache,
  useSyncDownloadedPlayback,
} from "@/hooks/useRevalidatePlaybackProgressCache";
import {
  useCompletedDownloads,
  useDownloadActions,
} from "@/providers/DownloadProvider";
import {
  HomeRowResetProvider,
  useResetHomeRows,
} from "@/providers/HomeRowResetProvider";
import { useIntroSheet } from "@/providers/IntroSheetProvider";
import {
  apiAtom,
  pendingAccountSaveAtom,
  userAtom,
} from "@/providers/JellyfinProvider";
import {
  OfflineModeProvider,
  useOfflineMode,
} from "@/providers/OfflineModeProvider";
import {
  useDismissedNextUp,
  useRefreshDismissedNextUp,
} from "@/utils/atoms/dismissedNextUp";
import { SortByOption, SortOrderOption } from "@/utils/atoms/filters";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { useSetting, useSettingsActions } from "@/utils/atoms/settings";
import {
  startupReadySessionAtom,
  startupSessionKey,
} from "@/utils/atoms/startupReady";
import { eventBus } from "@/utils/eventBus";
import { NEW_EPISODE_COUNT_ROOT } from "@/utils/jellyfin/showCards";
import {
  cachedBatchedJustWatchHomeRow,
  clearJustWatchCache,
  JUSTWATCH_HOME_ROWS,
} from "@/utils/justWatchLists";
import { storage } from "@/utils/mmkv";
import {
  markNavTap,
  useFocusNavTimingStage,
  useNavTimingStage,
} from "@/utils/navTiming";
import {
  isRecommendedLibrary,
  libraryGridPageSize,
  libraryGridQueryOptions,
  prefetchLibraryLanding,
  resolveInitialMobileFilters,
} from "@/utils/query/libraryQueries";
import { userViewsQuery } from "@/utils/query/userViews";
import { serverHost } from "@/utils/serverHost";

// Conditionally load TV version
/**
 * How long the priority-1 sections get to settle before lower-priority ones are
 * released anyway. Only reached when a request hangs rather than resolving or
 * rejecting; a healthy or cleanly-failing Home passes the gate well before this.
 */
const PRIORITY_GATE_DEADLINE_MS = 8000;

/** Home's first requests go ahead of the downloads' progress sync. */
const START_SYNC_DELAY_MS = 3000;

/**
 * TV platforms keep Wave-2 rows staggered behind Wave-1 Continue Watching /
 * Next Up. Mobile phones (both iOS and Android) run Wave-1 and Recently Added
 * Movies/TV concurrently to eliminate the extra RTT gap before Home settles.
 */
const staggerLowPriority = Platform.isTV;

const OUTER_DRAW_DISTANCE = Platform.OS === "android" ? 120 : 250;
const OUTER_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;

const HomeTV = Platform.isTV ? require("./Home.tv").Home : null;

type InfiniteScrollingCollectionListSection = {
  type: "InfiniteScrollingCollectionList";
  title?: string;
  /** Small line over the title, as on the TV. */
  kicker?: string;
  accent?: string;
  queryKey: (string | undefined | null)[];
  queryFn: QueryFunction<BaseItemDto[], any, number>;
  orientation?: "horizontal" | "vertical";
  pageSize?: number;
  staleTime?: number;
  priority?: 1 | 2; // 1 = high priority (loads first), 2 = low priority
  parentId?: string; // Library ID for "See All" navigation
  /** Recently Added: show names and "N New" on Season and Series cards. */
  recentlyAdded?: boolean;
};

type MediaListSectionType = {
  type: "MediaListSection";
  queryKey: (string | undefined)[];
  queryFn: QueryFunction<BaseItemDto>;
  priority?: 1 | 2;
};

type StreamingSection = {
  type: "Streaming";
  queryKey: string[];
};

/** One of the four server-made discovery rows the media server works out (`justwatch-home`). */
type JustWatchSection = {
  type: "JustWatch";
  row: (typeof JUSTWATCH_HOME_ROWS)[number];
  queryKey: string[];
  queryFn: QueryFunction<BaseItemDto[]>;
};

type Section =
  | InfiniteScrollingCollectionListSection
  | MediaListSectionType
  | StreamingSection
  | JustWatchSection;

const OFFLINE_CARD_STYLE = { width: railCardWidth("vertical") } as const;
const OFFLINE_ROW_STYLE = {
  paddingHorizontal: Sizes.gutter,
  flexDirection: "row",
  gap: RAIL_GAP,
} as const;

const OfflineHomeDownloads = memo<{
  host: string;
  onRetry: () => void;
  retryLoading: boolean;
}>(function OfflineHomeDownloads({ host, onRetry, retryLoading }) {
  const { t } = useTranslation();
  const downloadedItems = useCompletedDownloads();
  const itemKeys = useMemo(
    () => downloadedItems.map((d) => d.item.Id ?? ""),
    [downloadedItems],
  );
  return (
    <View style={{ flex: 1, backgroundColor: NeonBoard.stage }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>
        <OfflineNotice host={host} onRetry={onRetry} loading={retryLoading} />
        <OfflineModeProvider isOffline>
          <SectionHeader
            title={t("states.downloads_title")}
            count={downloadedItems.length}
          />
          <HomeRowScrollView
            rowKey='downloads'
            itemKeys={itemKeys}
            showsHorizontalScrollIndicator={false}
          >
            <View style={OFFLINE_ROW_STYLE}>
              {downloadedItems.map((d) => (
                <TouchableItemRouter
                  key={d.item.Id}
                  item={d.item}
                  style={OFFLINE_CARD_STYLE}
                >
                  <ItemCard item={d.item} orientation='vertical' />
                  <ItemCardText item={d.item} />
                </TouchableItemRouter>
              ))}
            </View>
          </HomeRowScrollView>
        </OfflineModeProvider>
      </ScrollView>
    </View>
  );
});

const StreamystatsFooter = memo<{
  enabled: boolean;
  movieRecs: boolean;
  seriesRecs: boolean;
  promotedWatchlists: boolean;
}>(function StreamystatsFooter({
  enabled,
  movieRecs,
  seriesRecs,
  promotedWatchlists,
}) {
  const { t } = useTranslation();
  if (!movieRecs && !seriesRecs && !promotedWatchlists) return null;
  return (
    <View className='flex flex-col space-y-4'>
      {movieRecs && (
        <StreamystatsRecommendations
          title={t("home.settings.plugins.streamystats.recommended_movies")}
          type='Movie'
          enabled={enabled}
        />
      )}
      {seriesRecs && (
        <StreamystatsRecommendations
          title={t("home.settings.plugins.streamystats.recommended_series")}
          type='Series'
          enabled={enabled}
        />
      )}
      {promotedWatchlists && (
        <StreamystatsPromotedWatchlists enabled={enabled} />
      )}
    </View>
  );
});

const HomeSectionItem = memo<{
  section: Section;
  allHighPrioritySettled: boolean;
  aboveFoldSettled: boolean;
  excludeDismissedSeries: (item: BaseItemDto) => boolean;
  onHighPrioritySettled: (queryKey: (string | undefined | null)[]) => void;
  onRecentSettled: (queryKey: (string | undefined | null)[]) => void;
  onSeeAll: (parentId: string) => void;
  isLast: boolean;
  streamyMovieRecs: boolean;
  streamySeriesRecs: boolean;
  streamyPromoted: boolean;
}>(function HomeSectionItem({
  section,
  allHighPrioritySettled,
  aboveFoldSettled,
  excludeDismissedSeries,
  onHighPrioritySettled,
  onRecentSettled,
  onSeeAll,
  isLast,
  streamyMovieRecs,
  streamySeriesRecs,
  streamyPromoted,
}) {
  const { t } = useTranslation();

  const handleSettled = useCallback(() => {
    if (section.type !== "InfiniteScrollingCollectionList") return;
    if (section.priority === 1) {
      onHighPrioritySettled(section.queryKey);
    } else if (section.recentlyAdded) {
      onRecentSettled(section.queryKey);
    }
  }, [section, onHighPrioritySettled, onRecentSettled]);

  const handlePressSeeAll = useMemo(() => {
    if (
      section.type !== "InfiniteScrollingCollectionList" ||
      !section.parentId
    ) {
      return undefined;
    }
    const parentId = section.parentId;
    return () => onSeeAll(parentId);
  }, [section, onSeeAll]);

  const footer = isLast ? (
    <StreamystatsFooter
      enabled={allHighPrioritySettled}
      movieRecs={streamyMovieRecs}
      seriesRecs={streamySeriesRecs}
      promotedWatchlists={streamyPromoted}
    />
  ) : null;

  if (section.type === "Streaming") {
    return (
      <View>
        <StreamingServicesRow queryKey={section.queryKey} />
        {footer}
      </View>
    );
  }

  if (section.type === "JustWatch") {
    const { row } = section;
    return (
      <View>
        <ScrollingCollectionList
          title={t(row.title)}
          kicker={t(row.kicker)}
          accent={row.accent === "movie" ? NeonBoard.movie : NeonBoard.show}
          queryKey={section.queryKey}
          queryFn={section.queryFn}
          enabled={aboveFoldSettled}
          hideIfEmpty
        />
        {footer}
      </View>
    );
  }

  if (section.type === "InfiniteScrollingCollectionList") {
    const isHighPriority = section.priority === 1;
    const needsSettledCallback = isHighPriority || section.recentlyAdded;
    return (
      <View className='flex flex-col space-y-4'>
        <InfiniteScrollingCollectionList
          title={section.title}
          kicker={section.kicker}
          accent={section.accent}
          queryKey={section.queryKey}
          queryFn={section.queryFn}
          orientation={section.orientation}
          // Only the two rails Jellyfin's Next Up feeds into. Dismissing a
          // series must not hide its episodes from Recently Added or a library.
          excludeItem={
            section.queryKey[1] === "continueAndNextUp" ||
            section.queryKey[1] === "nextUp-all"
              ? excludeDismissedSeries
              : undefined
          }
          hideIfEmpty
          pageSize={section.pageSize}
          staleTime={section.staleTime}
          enabled={
            isHighPriority || !staggerLowPriority || allHighPrioritySettled
          }
          onSettled={needsSettledCallback ? handleSettled : undefined}
          onPressSeeAll={handlePressSeeAll}
          recentlyAdded={section.recentlyAdded}
        />
        {footer}
      </View>
    );
  }

  if (section.type === "MediaListSection") {
    return (
      <View className='flex flex-col space-y-4'>
        <MediaListSection
          queryKey={section.queryKey}
          queryFn={section.queryFn}
        />
        {footer}
      </View>
    );
  }

  return null;
});

const HomeMobile = () => {
  useSetPageAccent(NeonBoard.home);
  const router = useRouter();
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const isOffline = useOfflineMode();
  const { excludeItem: excludeDismissedSeries } = useDismissedNextUp();
  const insets = useSafeAreaInsets();
  const { refreshStreamyfinPluginSettings } = useSettingsActions();
  const hiddenLibraries = useSetting("hiddenLibraries");
  const mergeNextUpAndContinueWatching = useSetting(
    "mergeNextUpAndContinueWatching",
  );
  const homeConfig = useSetting("home");
  const usePopularPlugin = useSetting("usePopularPlugin");
  const streamyStatsMovieRecommendations = Boolean(
    useSetting("streamyStatsMovieRecommendations"),
  );
  const streamyStatsSeriesRecommendations = Boolean(
    useSetting("streamyStatsSeriesRecommendations"),
  );
  const streamyStatsPromotedWatchlists = Boolean(
    useSetting("streamyStatsPromotedWatchlists"),
  );
  const navigation = useNavigation();
  const scrollRef = useRef<FlashListRef<Section>>(null);
  const hasDownloads = useAtomValue(hasDownloadsAtom);
  const { cleanCacheDirectory } = useDownloadActions();
  const {
    isConnected,
    serverConnected,
    loading: retryLoading,
    retryCheck,
  } = useNetworkStatus();
  // Initialize to current `isConnected` so initial Home mount never triggers a
  // spurious `invalidateCache()` refetch storm; only offline -> online does.
  const prevIsConnected = useRef<boolean>(isConnected);
  const invalidateCache = useInvalidatePlaybackProgressCache();
  const syncDownloadedPlayback = useSyncDownloadedPlayback();
  const queryClient = useQueryClient();
  const resetHomeRows = useResetHomeRows();

  // Which of Home's two trees to show: the sections, or an offline notice.
  // Only switched while Home is on screen. Home stays mounted, frozen by
  // react-native-screens, while the player covers it; a network drop and
  // return during playback swapped the tree out and back, remounting every
  // FlashList inside the frozen screen, and their layout updates looped until
  // React threw "Maximum update depth exceeded" and the app died (Android
  // emulator, 5 of 5 runs). Held, the sections stay mounted while covered and
  // their queries refetch on reconnect as usual.
  const isFocused = useIsFocused();
  const reachable = isConnected && serverConnected === true;
  useRefreshDismissedNextUp(isFocused && reachable);
  const [showSections, setShowSections] = useState(reachable);
  useEffect(() => {
    if (isFocused) setShowSections(reachable);
  }, [isFocused, reachable]);
  const [settledSections, setSettledSections] = useState<Set<string>>(
    () => new Set(),
  );
  const [settledRecentKeys, setSettledRecentKeys] = useState<Set<string>>(
    () => new Set(),
  );
  /**
   * Snapshot of the merged Continue/Next Up feed. Held outside the query so
   * client-side pages slice one fetch instead of re-merging the same two
   * requests for every page.
   */
  const mergedFeedRef = useRef<BaseItemDto[] | null>(null);
  /**
   * Releases the priority gate unconditionally once the initial stagger has had
   * long enough. A request that neither resolves nor rejects — a reachable but
   * unresponsive server — would otherwise hold every lower-priority section at
   * enabled={false} indefinitely.
   */
  const [priorityDeadlinePassed, setPriorityDeadlinePassed] = useState(false);
  const { showIntro } = useIntroSheet();
  // Gate the intro so it can't steal presentation from the post-login
  // save-account sheet (both are BottomSheetModals): wait until no save is pending.
  const pendingAccountSave = useAtomValue(pendingAccountSaveAtom);

  // Fallback refresh for newly added content when returning to the home screen
  // (primary path is the LibraryChanged WebSocket event).
  useRefreshLibraryOnFocus();

  // Show intro modal on first launch
  useEffect(() => {
    const hasShownIntro = storage.getBoolean("hasShownIntro");
    // Defer while the save-account sheet is up; this effect re-runs and schedules
    // the intro once the sheet is dismissed (pendingAccountSaveAtom cleared).
    if (!hasShownIntro && !pendingAccountSave) {
      const timer = setTimeout(() => {
        showIntro();
      }, 1000);

      return () => {
        clearTimeout(timer);
      };
    }
  }, [showIntro, pendingAccountSave]);

  useEffect(() => {
    if (isConnected && !prevIsConnected.current) {
      void invalidateCache();
    }
    prevIsConnected.current = isConnected;
  }, [isConnected, invalidateCache]);

  // The effect above skips a start that is already online, but downloads
  // watched offline before the app was closed still have progress to send.
  const syncedAtStartRef = useRef(!isConnected);
  useEffect(() => {
    if (syncedAtStartRef.current) return;
    const timer = setTimeout(() => {
      syncedAtStartRef.current = true;
      void syncDownloadedPlayback().then((serverChanged) => {
        if (serverChanged) return invalidateCache();
      });
    }, START_SYNC_DELAY_MS);
    return () => clearTimeout(timer);
  }, [syncDownloadedPlayback, invalidateCache]);

  useEffect(() => {
    if (Platform.isTV) {
      navigation.setOptions({
        headerLeft: () => null,
      });
    }
  }, [navigation]);

  useEffect(() => {
    const unsubscribe = eventBus.on("scrollToTop", () => {
      if (navigation.isFocused()) {
        resetHomeRows();
        scrollRef.current?.scrollToOffset({
          offset: Platform.isTV ? -152 : -100,
          animated: true,
        });
      }
    });

    return () => {
      unsubscribe();
    };
  }, [navigation, resetHomeRows]);

  const {
    data,
    isError: e1,
    isLoading: l1,
    isPlaceholderData: isUserViewsPlaceholder,
  } = useQuery(userViewsQuery(api, user?.Id));

  const userViews = useMemo(
    () => data?.filter((l) => !hiddenLibraries?.includes(l.Id!)),
    [data, hiddenLibraries],
  );

  // The libraries in Recently Added, as on the TV: every movie and show
  // library except Stand Up Comedy and Sports (Boxing and UFC count as Sports).
  const collections = useMemo(() => {
    const allow = ["movies", "tvshows"];
    const excluded = [NeonBoard.standup, NeonBoard.sports];
    return (
      userViews?.filter(
        (c) =>
          c.CollectionType &&
          allow.includes(c.CollectionType) &&
          !excluded.includes(
            libraryAccent(c.CollectionType, c.Name) as
              | typeof NeonBoard.standup
              | typeof NeonBoard.sports,
          ),
      ) || []
    );
  }, [userViews]);

  const { refreshing: loading, onRefresh: refetch } = useManualRefresh(
    async () => {
      resetHomeRows();
      // Do NOT reset settledSections here. The priority gate only exists to
      // stagger the initial mount; every section is already on screen by the
      // time the user can pull. Clearing it flipped every priority-2 section
      // ("Recently added in …", suggestions) to enabled={false}, and
      // invalidateQueries only refetches *active* queries, so those rows were
      // marked stale but never refetched. They could not recover either:
      // InfiniteScrollingCollectionList fires onSettled once per mount, so the
      // gate never reopened until the app was force-quit and remounted.
      clearJustWatchCache(api?.basePath, user?.Id);
      clearNewEpisodeCountCache(api?.basePath, user?.Id);
      await refreshStreamyfinPluginSettings();
      // force: pulling to refresh is the user asserting they want fresh data.
      // The gated path skips invalidation whenever onlineManager reports offline
      // and resolves silently, so the spinner completes and nothing refetches.
      // Automatic callers keep the gated path so offline sessions keep a cache.
      try {
        await Promise.all([
          invalidateCache(true),
          // Recently Added's "N New" counts are kept while Home is open
          queryClient.invalidateQueries({
            queryKey: [NEW_EPISODE_COUNT_ROOT],
          }),
        ]);
      } finally {
        resetHomeRows();
      }
    },
  );

  const defaultSections = useMemo(() => {
    if (!api || !user?.Id) return [];

    // As on the TV (Nov 3): separate movie and show rows, each with up to
    // 25 titles. Group episodes into series, then merge each kind's libraries
    // newest first. Stand Up Comedy and Sports are excluded above.
    const recentlyAdded: InfiniteScrollingCollectionListSection[] = [
      "movies",
      "tvshows",
    ].flatMap((kind) => {
      const libraries = collections.filter((c) => c.CollectionType === kind);
      if (!libraries.length) return [];
      return [
        {
          type: "InfiniteScrollingCollectionList",
          title: t(
            kind === "movies" ? "home.kicker_movies" : "home.kicker_tv_shows",
          ),
          kicker: t("home.kicker_recently_added"),
          accent: kind === "movies" ? NeonBoard.movie : NeonBoard.show,
          queryKey: [
            "home",
            "recentlyAdded",
            kind,
            api.basePath,
            user.Id,
            ...libraries.map((c) => c.Id),
          ],
          queryFn: async ({ pageParam = 0, signal }) => {
            if (pageParam > 0) return [];
            const latest = await Promise.all(
              libraries.map((c) =>
                getUserLibraryApi(api)
                  .getLatestMedia(
                    {
                      userId: user.Id,
                      parentId: c.Id,
                      groupItems: true,
                      limit: 25,
                      fields: ["DateCreated", "PrimaryImageAspectRatio"],
                      imageTypeLimit: 1,
                      enableImageTypes: ["Primary", "Backdrop", "Thumb"],
                    },
                    { signal },
                  )
                  .then((response) => response.data)
                  // A library that fails just adds nothing, as on the TV.
                  .catch(() => [] as BaseItemDto[]),
              ),
            );
            return latest
              .flat()
              .sort(
                (a, b) =>
                  new Date(b.DateCreated ?? 0).getTime() -
                  new Date(a.DateCreated ?? 0).getTime(),
              )
              .slice(0, 25);
          },
          orientation: "vertical",
          pageSize: 25,
          staleTime: Freshness.catalog,
          priority: 2,
          recentlyAdded: true,
        },
      ];
    });

    // Helper to sort items by most recent activity
    const sortByRecentActivity = (items: BaseItemDto[]): BaseItemDto[] => {
      return items.sort((a, b) => {
        const dateA = a.UserData?.LastPlayedDate || a.DateCreated || "";
        const dateB = b.UserData?.LastPlayedDate || b.DateCreated || "";
        return new Date(dateB).getTime() - new Date(dateA).getTime();
      });
    };

    // Helper to deduplicate items by ID
    const deduplicateById = (items: BaseItemDto[]): BaseItemDto[] => {
      const seen = new Set<string>();
      return items.filter((item) => {
        if (!item.Id || seen.has(item.Id)) return false;
        seen.add(item.Id);
        return true;
      });
    };

    // Build the first sections based on merge setting
    const firstSections: Section[] = mergeNextUpAndContinueWatching
      ? [
          {
            // As on the TV: "NEXT UP &" over "CONTINUE WATCHING"
            title: t("home.continue_watching"),
            kicker: t("home.kicker_next_up"),
            queryKey: ["home", "continueAndNextUp"],
            queryFn: async ({ pageParam = 0, signal }) => {
              // There is no combined server endpoint, so the merged list is
              // built once per refresh and later pages slice that snapshot.
              // Re-merging on every page meant page 3 re-downloaded the same
              // 20 resume + 20 next-up items it had already merged twice.
              //
              // Page 0 is always a fresh fetch, so invalidation and
              // pull-to-refresh still pick up new media; an infinite query
              // refetches its pages in order, so later pages see the rebuilt
              // snapshot.
              if (pageParam === 0 || !mergedFeedRef.current) {
                const [resumeResponse, nextUpResponse] = await Promise.all([
                  getItemsApi(api).getResumeItems(
                    {
                      userId: user.Id,
                      enableImageTypes: ["Primary", "Backdrop", "Thumb"],
                      imageTypeLimit: 1,
                      enableTotalRecordCount: false,
                      // Videos only, as on the TV. Jellyfin also "resumes" a
                      // series or season with some episodes watched, which put
                      // the show next to its Next Up episode.
                      mediaTypes: ["Video"],
                      includeItemTypes: ["Movie", "Episode"],
                      startIndex: 0,
                      limit: 20,
                    },
                    { signal },
                  ),
                  getTvShowsApi(api).getNextUp(
                    {
                      userId: user?.Id,
                      startIndex: 0,
                      limit: 20,
                      imageTypeLimit: 1,
                      enableTotalRecordCount: false,
                      enableImageTypes: ["Primary", "Backdrop", "Thumb"],
                      enableResumable: false,
                    },
                    { signal },
                  ),
                ]);

                const resumeItems = resumeResponse.data.Items || [];
                const nextUpItems = nextUpResponse.data.Items || [];

                // One card per show: an episode in progress stands in for
                // its series' Next Up episode.
                const resumingSeries = new Set(
                  resumeItems.map((item) => item.SeriesId).filter(Boolean),
                );
                const combined = [
                  ...resumeItems,
                  ...nextUpItems.filter(
                    (item) =>
                      !item.SeriesId || !resumingSeries.has(item.SeriesId),
                  ),
                ];
                mergedFeedRef.current = deduplicateById(
                  sortByRecentActivity(combined),
                );
              }

              // Paginate client-side
              return mergedFeedRef.current.slice(pageParam, pageParam + 10);
            },
            type: "InfiniteScrollingCollectionList",
            orientation: "horizontal",
            pageSize: 10,
            staleTime: Freshness.progression,
            priority: 1,
          },
        ]
      : [
          {
            title: t("home.continue_watching"),
            queryKey: ["home", "resumeItems"],
            queryFn: async ({ pageParam = 0, signal }) =>
              (
                await getItemsApi(api).getResumeItems(
                  {
                    userId: user.Id,
                    enableImageTypes: ["Primary", "Backdrop", "Thumb"],
                    imageTypeLimit: 1,
                    enableTotalRecordCount: false,
                    // Videos only: no series or season cards (see above)
                    mediaTypes: ["Video"],
                    includeItemTypes: ["Movie", "Episode"],
                    startIndex: pageParam,
                    limit: 10,
                  },
                  { signal },
                )
              ).data.Items || [],
            type: "InfiniteScrollingCollectionList",
            orientation: "horizontal",
            pageSize: 10,
            staleTime: Freshness.progression,
            priority: 1,
          },
          {
            title: t("home.next_up"),
            queryKey: ["home", "nextUp-all"],
            queryFn: async ({ pageParam = 0, signal }) =>
              (
                await getTvShowsApi(api).getNextUp(
                  {
                    userId: user?.Id,
                    startIndex: pageParam,
                    limit: 10,
                    imageTypeLimit: 1,
                    enableTotalRecordCount: false,
                    enableImageTypes: ["Primary", "Backdrop", "Thumb"],
                    enableResumable: false,
                  },
                  { signal },
                )
              ).data.Items || [],
            type: "InfiniteScrollingCollectionList",
            orientation: "horizontal",
            pageSize: 10,
            staleTime: Freshness.progression,
            priority: 1,
          },
        ];

    const justWatch: JustWatchSection[] = JUSTWATCH_HOME_ROWS.map((row) => ({
      type: "JustWatch",
      row,
      queryKey: ["home", "justwatch", row.key, api.basePath, user.Id!],
      // All 4 JustWatch rows share one `justwatch-home` prefs read + one
      // deduplicated batched `/Items?ids=...` fetch per `(basePath, userId)`.
      queryFn: () => cachedBatchedJustWatchHomeRow(api, user.Id!, row.key),
    }));

    // The Streaming Services row goes in after the first rows (see `sections`)
    return [...firstSections, ...recentlyAdded, ...justWatch];
  }, [api, user?.Id, collections, t, mergeNextUpAndContinueWatching]);

  const customSections = useMemo(() => {
    if (!api || !user?.Id || !homeConfig?.sections) return [];
    const ss: Section[] = [];
    homeConfig.sections.forEach((section, index) => {
      const id = section.title || `section-${index}`;
      const pageSize = 10;
      ss.push({
        title: t(`${id}`),
        queryKey: ["home", "custom", String(index), section.title ?? null],
        queryFn: async ({ pageParam = 0, signal }) => {
          if (section.items) {
            const response = await getItemsApi(api).getItems(
              {
                userId: user?.Id,
                startIndex: pageParam,
                limit: section.items?.limit || pageSize,
                recursive: true,
                includeItemTypes: section.items?.includeItemTypes,
                sortBy: section.items?.sortBy,
                sortOrder: section.items?.sortOrder,
                filters: section.items?.filters,
                parentId: section.items?.parentId,
              },
              { signal },
            );
            return response.data.Items || [];
          }
          if (section.nextUp) {
            const response = await getTvShowsApi(api).getNextUp(
              {
                userId: user?.Id,
                startIndex: pageParam,
                limit: section.nextUp?.limit || pageSize,
                imageTypeLimit: 1,
                enableTotalRecordCount: false,
                enableImageTypes: ["Primary", "Backdrop", "Thumb"],
                enableResumable: section.nextUp?.enableResumable,
                enableRewatching: section.nextUp?.enableRewatching,
              },
              { signal },
            );
            return response.data.Items || [];
          }
          if (section.latest) {
            // getLatestMedia doesn't support startIndex, so we fetch all and slice client-side
            const allData =
              (
                await getUserLibraryApi(api).getLatestMedia(
                  {
                    userId: user?.Id,
                    includeItemTypes: section.latest?.includeItemTypes,
                    limit: section.latest?.limit || 10,
                    isPlayed: section.latest?.isPlayed,
                    groupItems: section.latest?.groupItems,
                  },
                  { signal },
                )
              ).data || [];

            // Simulate pagination by slicing
            return allData.slice(pageParam, pageParam + pageSize);
          }
          if (section.custom) {
            const response = await api.get<BaseItemDtoQueryResult>(
              section.custom.endpoint,
              {
                params: {
                  ...(section.custom.query || {}),
                  userId: user?.Id,
                  startIndex: pageParam,
                  limit: pageSize,
                },
                headers: section.custom.headers || {},
                signal,
              },
            );
            return response.data.Items || [];
          }
          return [];
        },
        type: "InfiniteScrollingCollectionList",
        orientation: section?.orientation || "vertical",
        pageSize,
        // First 2 custom sections are high priority
        priority: index < 2 ? 1 : 2,
      });
    });
    return ss;
  }, [api, user?.Id, homeConfig?.sections, t]);

  const sections = useMemo(() => {
    const base = homeConfig?.sections ? customSections : defaultSections;
    if (!api || !user?.Id) return base;
    // Follow Continue Watching / Next Up, as on the TV; custom layouts keep
    // their first two rows. The tagged rows are local and never require
    // server plugin settings.
    const index = homeConfig?.sections
      ? Math.min(2, base.length)
      : mergeNextUpAndContinueWatching
        ? 1
        : 2;
    const streaming: StreamingSection = {
      type: "Streaming",
      queryKey: ["home", "streaming", api.basePath, user.Id],
    };
    return [...base.slice(0, index), streaming, ...base.slice(index)];
  }, [
    api,
    user?.Id,
    homeConfig?.sections,
    mergeNextUpAndContinueWatching,
    customSections,
    defaultSections,
  ]);

  // Get all high priority & recently-added section keys and check if settled
  // (either via child `onSettled` callback OR already synchronously hydrated
  // in `queryClient` from `:boot` MMKV persistence).
  const highPrioritySections = useMemo(
    () =>
      sections
        .filter((s) => "priority" in s && s.priority === 1)
        .map((s) => ({ key: s.queryKey.join("-"), queryKey: s.queryKey })),
    [sections],
  );

  const expectedRecentSections = useMemo(
    () =>
      sections
        .filter(
          (s): s is InfiniteScrollingCollectionListSection =>
            s.type === "InfiniteScrollingCollectionList" &&
            s.recentlyAdded === true,
        )
        .map((s) => ({ key: s.queryKey.join("-"), queryKey: s.queryKey })),
    [sections],
  );

  const isSectionHydrated = (queryKey: readonly unknown[]) => {
    const state = queryClient.getQueryState(queryKey);
    return state?.status === "success" && state.data !== undefined;
  };

  const highPrioritySectionsSettled = highPrioritySections.every(
    ({ key, queryKey }) =>
      settledSections.has(key) || isSectionHydrated(queryKey),
  );
  const allHighPrioritySettled =
    priorityDeadlinePassed || highPrioritySectionsSettled;

  const recentSectionsSettled = expectedRecentSections.every(
    ({ key, queryKey }) =>
      settledRecentKeys.has(key) || isSectionHydrated(queryKey),
  );
  const allRecentSettled = priorityDeadlinePassed || recentSectionsSettled;

  const hasAnyRecentSettled = expectedRecentSections.some(
    ({ key, queryKey }) =>
      settledRecentKeys.has(key) || isSectionHydrated(queryKey),
  );

  const aboveFoldSettled =
    priorityDeadlinePassed ||
    (!l1 && allHighPrioritySettled && allRecentSettled);

  const allHighPrioritySettledRef = useRef(highPrioritySectionsSettled);
  allHighPrioritySettledRef.current = highPrioritySectionsSettled;
  const allRecentSettledRef = useRef(recentSectionsSettled);
  allRecentSettledRef.current = recentSectionsSettled;

  // Defer cache-directory cleanup off cold boot until above-the-fold Home has
  // settled and active interactions complete (runs at most once per mount).
  const hasCleanedCacheRef = useRef(false);
  useEffect(() => {
    if (!aboveFoldSettled || hasCleanedCacheRef.current) return;
    const handle = InteractionManager.runAfterInteractions(() => {
      if (hasCleanedCacheRef.current) return;
      hasCleanedCacheRef.current = true;
      cleanCacheDirectory().catch((_e) =>
        console.error("Something went wrong cleaning cache directory"),
      );
    });
    return () => {
      handle.cancel();
    };
  }, [aboveFoldSettled, cleanCacheDirectory]);

  useEffect(() => {
    if (aboveFoldSettled) return;
    const timer = setTimeout(
      () => setPriorityDeadlinePassed(true),
      PRIORITY_GATE_DEADLINE_MS,
    );
    return () => clearTimeout(timer);
  }, [aboveFoldSettled]);

  const setStartupReady = useSetAtom(startupReadySessionAtom);
  useEffect(() => {
    const key = startupSessionKey(api?.basePath, user?.Id);
    if (!isFocused || !key || l1 || !allHighPrioritySettled) return;
    const frame = requestAnimationFrame(() => setStartupReady(key));
    return () => cancelAnimationFrame(frame);
  }, [
    api?.basePath,
    user?.Id,
    isFocused,
    l1,
    allHighPrioritySettled,
    setStartupReady,
  ]);

  const markSectionSettled = useCallback(
    (queryKey: (string | undefined | null)[]) => {
      if (allHighPrioritySettledRef.current) return;
      const key = queryKey.join("-");
      setSettledSections((prev) =>
        prev.has(key) ? prev : new Set(prev).add(key),
      );
    },
    [],
  );

  const markRecentSettled = useCallback(
    (queryKey: (string | undefined | null)[]) => {
      if (allRecentSettledRef.current) return;
      const key = queryKey.join("-");
      setSettledRecentKeys((prev) =>
        prev.has(key) ? prev : new Set(prev).add(key),
      );
    },
    [],
  );

  const handleSeeAll = useCallback(
    (parentId: string) => {
      const nav = {
        // Home's own stack, so Back returns to Home rather than
        // walking the Library tab's history.
        pathname: "/(auth)/(tabs)/(home)/library/[libraryId]" as const,
        params: {
          libraryId: parentId,
          sortBy: SortByOption.DateCreated,
          sortOrder: SortOrderOption.Descending,
        },
      };
      markNavTap(nav);
      if (
        !isOffline &&
        !Platform.isTV &&
        onlineManager.isOnline() &&
        api &&
        user?.Id
      ) {
        const library = userViews?.find((view) => view.Id === parentId);
        const screenWidth = Dimensions.get("window").width;
        if (library && isRecommendedLibrary(library)) {
          void prefetchLibraryLanding(
            queryClient,
            api,
            user.Id,
            library,
            screenWidth,
            { storage },
          ).catch(() => undefined);
        } else {
          const filters = resolveInitialMobileFilters(
            {
              libraryId: parentId,
              sortBy: SortByOption.DateCreated,
              sortOrder: SortOrderOption.Descending,
            },
            storage,
          );
          void queryClient
            .prefetchInfiniteQuery(
              libraryGridQueryOptions({
                api,
                userId: user.Id,
                libraryId: parentId,
                collectionType: library?.CollectionType,
                selectedGenres: filters.selectedGenres,
                selectedYears: filters.selectedYears,
                selectedTags: filters.selectedTags,
                sortBy: [SortByOption.DateCreated],
                sortOrder: [SortOrderOption.Descending],
                filterBy: filters.filterBy,
                searchTerm: "",
                jumpStart: 0,
                pageSize: libraryGridPageSize(screenWidth),
                group: null,
              }),
            )
            .catch(() => undefined);
        }
      }
      router.push(nav as any);
    },
    [router, isOffline, api, user?.Id, userViews, queryClient],
  );

  const homeHasContent = showSections && !l1 && sections.length > 0;
  const homeFullReady =
    homeHasContent &&
    !isUserViewsPlaceholder &&
    allHighPrioritySettled &&
    (expectedRecentSections.length === 0 || hasAnyRecentSettled);
  useNavTimingStage("home-cold", "cold", "content", homeHasContent);
  useNavTimingStage("home-cold", "cold", "full", homeFullReady);
  useNavTimingStage("home-switch", user?.Id, "content", homeHasContent);
  useNavTimingStage("home-switch", user?.Id, "full", homeFullReady);
  useNavTimingStage("login-approve", "approve", "content", homeHasContent);
  useNavTimingStage("login-approve", "approve", "full", homeFullReady);
  useFocusNavTimingStage("home", "tab", "content", homeHasContent);
  useFocusNavTimingStage("home", "tab", "full", homeFullReady);

  useHomeIdlePrefetch({
    enabled: isFocused && reachable && showSections,
    aboveFoldSettled: homeFullReady && aboveFoldSettled,
    userViews,
  });

  const listHeader = useMemo(
    () => (usePopularPlugin ? <LargeMovieCarousel /> : null),
    [usePopularPlugin],
  );

  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left,
      paddingRight: insets.right,
      paddingBottom: 16,
    }),
    [insets.left, insets.right],
  );

  const sectionsLength = sections.length;
  const renderSection = useCallback(
    ({ item: section, index }: { item: Section; index: number }) => (
      <HomeSectionItem
        section={section}
        allHighPrioritySettled={allHighPrioritySettled}
        aboveFoldSettled={aboveFoldSettled}
        excludeDismissedSeries={excludeDismissedSeries}
        onHighPrioritySettled={markSectionSettled}
        onRecentSettled={markRecentSettled}
        onSeeAll={handleSeeAll}
        isLast={index === sectionsLength - 1}
        streamyMovieRecs={streamyStatsMovieRecommendations}
        streamySeriesRecs={streamyStatsSeriesRecommendations}
        streamyPromoted={streamyStatsPromotedWatchlists}
      />
    ),
    [
      allHighPrioritySettled,
      aboveFoldSettled,
      excludeDismissedSeries,
      markSectionSettled,
      markRecentSettled,
      handleSeeAll,
      sectionsLength,
      streamyStatsMovieRecommendations,
      streamyStatsSeriesRecommendations,
      streamyStatsPromotedWatchlists,
    ],
  );

  // Server unreachable with downloads on the phone: the offline notice row
  // and the downloaded items, instead of a dead end.
  if (
    !showSections &&
    serverConnected === false &&
    hasDownloads &&
    !Platform.isTV
  ) {
    return (
      <OfflineHomeDownloads
        host={serverHost(api?.basePath)}
        onRetry={retryCheck}
        retryLoading={retryLoading}
      />
    );
  }

  if (!showSections) {
    let title = "";
    let subtitle = "";

    if (!isConnected) {
      title = t("home.no_internet");
      subtitle = t("home.no_internet_message");
    } else if (serverConnected === null) {
      title = t("home.checking_server_connection");
      subtitle = t("home.checking_server_connection_message");
    } else if (!serverConnected) {
      title = t("home.server_unreachable");
      subtitle = t("home.server_unreachable_message");
    }
    const waiting = isConnected && serverConnected === null;
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: NeonBoard.stage,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 32,
        }}
      >
        <View
          style={{
            width: 56,
            height: 56,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: waiting ? NeonBoard.warn : NeonBoard.red,
            backgroundColor: NeonBoard.card,
            marginBottom: 16,
          }}
        >
          <Ionicons
            name={waiting ? "time-outline" : "cloud-offline-outline"}
            size={26}
            color={waiting ? NeonBoard.warn : NeonBoard.red}
          />
        </View>
        <Text variant='pageTitle' style={{ fontSize: 22, textAlign: "center" }}>
          {title}
        </Text>
        <Text
          variant='body'
          muted
          style={{ fontSize: 13, textAlign: "center", marginTop: 6 }}
        >
          {subtitle}
        </Text>

        <View style={{ marginTop: 20, width: "100%", gap: 10 }}>
          {!waiting && (
            <Button
              variant='border'
              onPress={retryCheck}
              loading={retryLoading}
              iconLeft={
                <Ionicons name='refresh' size={16} color={NeonBoard.volt} />
              }
            >
              {t("home.retry")}
            </Button>
          )}
          {!Platform.isTV && hasDownloads && (
            <Button
              color='white'
              variant='border'
              onPress={() => router.push("/(auth)/downloads")}
            >
              {t("home.go_to_downloads")}
            </Button>
          )}
        </View>
      </View>
    );
  }

  if (e1)
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: NeonBoard.stage,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 32,
        }}
      >
        <View
          style={{
            width: 56,
            height: 56,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: NeonBoard.red,
            backgroundColor: NeonBoard.card,
            marginBottom: 16,
          }}
        >
          <Ionicons
            name='alert-circle-outline'
            size={26}
            color={NeonBoard.red}
          />
        </View>
        <Text variant='pageTitle' style={{ fontSize: 22 }}>
          {t("home.oops")}
        </Text>
        <Text
          variant='body'
          muted
          style={{ fontSize: 13, textAlign: "center", marginTop: 6 }}
        >
          {t("home.error_message")}
        </Text>
        <Button
          variant='border'
          onPress={refetch}
          style={{ marginTop: 20, alignSelf: "stretch" }}
        >
          {t("home.retry")}
        </Button>
      </View>
    );

  return (
    <View style={{ flex: 1, backgroundColor: NeonBoard.stage }}>
      <LoadingLine active={l1} />
      {/* Virtualized: the outer ScrollView mounted every section (and every
          rail's first page of cards) at once. FlashList mounts sections near
          the viewport. Each section is its own item type so a cell is never
          recycled into a different section, which would hand one rail's
          horizontal scroll position to another. */}
      <FlashList
        ref={scrollRef}
        data={sections}
        keyExtractor={sectionKey}
        getItemType={sectionKey}
        nestedScrollEnabled
        contentInsetAdjustmentBehavior='automatic'
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={refetch}
            tintColor={NeonBoard.volt}
            colors={[NeonBoard.volt]}
            progressBackgroundColor={NeonBoard.card}
          />
        }
        contentContainerStyle={contentContainerStyle}
        ItemSeparatorComponent={SectionGap}
        ListHeaderComponent={listHeader}
        renderItem={renderSection}
        drawDistance={OUTER_DRAW_DISTANCE}
        overrideProps={OUTER_OVERRIDE_PROPS}
      />
    </View>
  );
};

const sectionKey = (section: { queryKey: readonly unknown[] }) =>
  section.queryKey.join("-");
const SectionGap = () => <View style={{ height: 4 }} />;

// Exported component that renders TV or mobile version based on platform
export const Home = () => {
  const isKid = useAtomValue(userAtom)?.Policy?.MaxParentalRating != null;
  if (Platform.isTV && HomeTV) {
    return <HomeTV />;
  }
  return (
    <HomeRowResetProvider>
      {isKid ? <KidHome /> : <HomeMobile />}
    </HomeRowResetProvider>
  );
};
