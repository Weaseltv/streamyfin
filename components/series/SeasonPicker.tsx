import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList, type ListRenderItem } from "@shopify/flash-list";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { atom, useAtom, useAtomValue } from "jotai";
import {
  createContext,
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Platform, TouchableOpacity, View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FastFeather } from "@/components/common/FastIcon";
import { HeaderIcon } from "@/components/common/HeaderIcon";
import { LoadingLine } from "@/components/common/LoadingLine";
import {
  NearScreenAnchor,
  NearScreenProvider,
  useNearScreenScroll,
} from "@/components/common/NearScreen";
import { NeonListMenu } from "@/components/common/NeonMenuSheet";
import { SectionHeader } from "@/components/common/SectionHeader";
import {
  EpisodeRow,
  getEpisodePillLabel,
} from "@/components/series/EpisodeRow";
import { NeonBoard } from "@/constants/Colors";
import { Scrims, Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import { usePlayMedia } from "@/hooks/usePlayMedia";
import { useSeriesSeasons } from "@/hooks/useSeriesSeasons";
import {
  downloadsRefreshAtom,
  useDownloadActions,
} from "@/providers/DownloadProvider";
import { useGlobalModalActions } from "@/providers/GlobalModalProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { seasonIndexAtom } from "@/utils/atoms/seasonIndex";
import { getDownloadedEpisodesForSeason } from "@/utils/downloads/offline-series";
import { getEpisodePillColumnWidth } from "@/utils/episodePill";
import { useNavTimingStage } from "@/utils/navTiming";
import {
  fetchSeasonEpisodes,
  numberedSeasonId,
  seasonEpisodesQueryKey,
  seasonNumberEpisodesQueryKey,
} from "@/utils/query/seasonEpisodes";
import { isSeasonSettled } from "@/utils/seasonSettled";
import { Text } from "../common/Text";
import { DownloadItems } from "../DownloadItem";
import { PlayedStatus } from "../PlayedStatus";

type Props = {
  item: BaseItemDto;
  /** The route's seasonId (when opened from a Season card), fetched immediately in RTT 1. */
  initialSeasonId?: string;
  /** The season the link names: shown instead of the remembered season. */
  initialSeasonIndex?: number;
  /**
   * Called once the linked season has been looked for in the season list.
   * The show page then stops passing it, so a later remount of the picker
   * keeps the season the viewer has picked since.
   */
  onInitialSeasonUsed?: () => void;
  /** The episode that carries the tally (next up). */
  currentEpisodeId?: string | null;
  headerImage: ReactElement;
  pageHeader: ReactNode;
  /** Below the episodes (More Like This). */
  pageFooter?: ReactNode;
  /**
   * Called once the season on screen has been drawn, or when there is no
   * season to draw.
   */
  onSeasonShown?: () => void;
  /**
   * False while `item` is a tapped card standing in for the show: the
   * season's Download and Played buttons (and `full` timing) wait for the
   * show's own details.
   */
  seasonActionsReady?: boolean;
  /** The season on screen, once known and whenever it changes. */
  onSeasonChange?: (season: BaseItemDto) => void;
};

const AnimatedEpisodes = Animated.createAnimatedComponent(
  FlashList<BaseItemDto>,
);

export { seasonIndexAtom };

const zeroRevisionAtom = atom(0);
const episodeKeyExtractor = (episode: BaseItemDto) => episode.Id!;
const EMPTY_EPISODES: BaseItemDto[] = [];
const EPISODES_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 3 } : undefined;
const BACKDROP_CONTAINER_STYLE = {
  height: 210,
  backgroundColor: NeonBoard.stage,
} as const;
const OVERLAP_CONTAINER_STYLE = { marginTop: -40 } as const;
const BACKDROP_GRADIENT_STYLE = {
  position: "absolute" as const,
  left: 0,
  right: 0,
  top: -170,
  height: 210,
};
const STAGE_UNDERLAY_STYLE = {
  position: "absolute" as const,
  left: 0,
  right: 0,
  top: 40,
  bottom: 0,
  backgroundColor: NeonBoard.stage,
};
const CONTROLS_ROW_STYLE = {
  paddingLeft: Sizes.gutter,
  paddingRight: 4,
  gap: 8,
} as const;
const TRIGGER_COL_STYLE = {
  flex: 1,
  minWidth: 0,
  alignItems: "flex-start" as const,
};
const TRIGGER_BOX_BASE_STYLE = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  gap: 6,
  height: Sizes.chip,
  paddingLeft: 11,
  paddingRight: 8,
  borderWidth: 1,
  borderColor: NeonBoard.show,
  backgroundColor: "rgba(0,0,0,0.8)",
};
const TRIGGER_BOX_DISABLED_STYLE = {
  ...TRIGGER_BOX_BASE_STYLE,
  opacity: 0.5,
};
const TRIGGER_LABEL_STYLE = { color: NeonBoard.show, maxWidth: 200 } as const;
const ACTIONS_ROW_STYLE = { gap: 4 } as const;
const LOADING_LINE_WRAP_STYLE = { marginTop: 10 } as const;

const SeasonMissingDownloadIcon = () => (
  <HeaderIcon name='downloads' size={20} tintColor={NeonBoard.mid} />
);
const SeasonDownloadedIcon = () => (
  <HeaderIcon name='downloaded' tintColor={NeonBoard.green} size={20} />
);

type SeasonControlsContextValue = {
  seasonsCount: number;
  selectedSeason: BaseItemDto | undefined;
  openSeasonMenu: () => void;
  episodes: BaseItemDto[] | undefined;
  isOffline: boolean;
  seasonActionsReady: boolean;
  loading: boolean;
};

const SeasonControlsContext = createContext<SeasonControlsContextValue | null>(
  null,
);

/**
 * Isolated season picker controls + loading line subscribed via context so
 * `episodes` / `episodesLoading` / `seasonsLoading` updates never recreate
 * FlashList's `ListHeaderComponent` backdrop & header subtree.
 */
const SeasonControlsBar = memo(function SeasonControlsBar() {
  const { t } = useTranslation();
  const ctx = useContext(SeasonControlsContext);
  if (!ctx) return null;
  const {
    seasonsCount,
    selectedSeason,
    openSeasonMenu,
    episodes,
    isOffline,
    seasonActionsReady,
    loading,
  } = ctx;

  return (
    <>
      <View className='flex flex-row items-center' style={CONTROLS_ROW_STYLE}>
        {/* One trigger in place of the horizontal chip strip. With 18
          seasons the strip scrolled under the download and played icons
          and clipped whichever chips sat beneath them; a single trigger
          has a fixed width and never reaches them. It opens the list
          menu WeaselTV uses for playlists and groups. */}
        <View style={TRIGGER_COL_STYLE}>
          <TouchableOpacity
            accessibilityRole='button'
            accessibilityLabel={t("item_card.seasons")}
            disabled={seasonsCount === 0}
            onPress={openSeasonMenu}
          >
            {/* Styled like the TV's season tabs: the chosen season in
                red on the dark backing the TV puts behind buttons */}
            <View
              style={
                seasonsCount === 0
                  ? TRIGGER_BOX_DISABLED_STYLE
                  : TRIGGER_BOX_BASE_STYLE
              }
            >
              <Text
                variant='chip'
                allowFontScaling={false}
                numberOfLines={1}
                style={TRIGGER_LABEL_STYLE}
              >
                {selectedSeason
                  ? selectedSeason.Name ||
                    `${t("item_card.season")} ${selectedSeason.IndexNumber}`
                  : t("item_card.seasons")}
              </Text>
              <FastFeather
                name='chevron-down'
                size={16}
                color={NeonBoard.show}
              />
            </View>
          </TouchableOpacity>
        </View>
        {episodes?.length && !isOffline && seasonActionsReady ? (
          <View
            className='flex flex-row items-center'
            style={ACTIONS_ROW_STYLE}
          >
            <DownloadItems
              title={t("item_card.download.download_season")}
              items={episodes}
              MissingDownloadIconComponent={SeasonMissingDownloadIcon}
              DownloadedIconComponent={SeasonDownloadedIcon}
            />
            <PlayedStatus items={episodes} />
          </View>
        ) : null}
      </View>
      <View style={LOADING_LINE_WRAP_STYLE}>
        {/* Sweeps while a request is under way. A season list that failed
            leaves the episodes un-asked-for ("pending" for good), which
            must not read as loading. */}
        <LoadingLine accent={NeonBoard.show} active={loading} />
      </View>
    </>
  );
});

export const SeasonPicker: React.FC<Props> = ({
  item,
  initialSeasonId,
  initialSeasonIndex,
  currentEpisodeId,
  headerImage,
  pageHeader,
  pageFooter,
  onSeasonShown,
  seasonActionsReady = true,
  onSeasonChange,
  onInitialSeasonUsed,
}) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const [seasonIndexState, setSeasonIndexState] = useAtom(seasonIndexAtom);
  const { t } = useTranslation();
  const isOffline = useOfflineMode();
  const { getDownloadedItems } = useDownloadActions();
  const { showModal, hideModal } = useGlobalModalActions();
  const playMedia = usePlayMedia();

  // The season this show was left on, for visits that name none
  const rememberedSeason = useMemo(
    () => seasonIndexState[item.Id ?? ""],
    [item.Id, seasonIndexState],
  );
  // A season the link names (a Season card opens its show at that season)
  // wins over the remembered one. Held until the season list resolves or the
  // viewer switches seasons.
  const [requestedSeason, setRequestedSeason] = useState(() =>
    initialSeasonIndex !== undefined && !Number.isNaN(initialSeasonIndex)
      ? initialSeasonIndex
      : undefined,
  );
  const [requestedSeasonId, setRequestedSeasonId] = useState<
    string | undefined
  >(() => initialSeasonId || undefined);
  const [userSwitchedSeason, setUserSwitchedSeason] = useState(false);

  // Online queries must not subscribe to download changes: see series/[id].
  const offlineRevision = useAtomValue(
    isOffline ? downloadsRefreshAtom : zeroRevisionAtom,
  );

  // The show page starts this same request alongside the show's own
  const {
    data: seasons,
    isPending: seasonsPending,
    isLoading: seasonsLoading,
  } = useSeriesSeasons(item.Id, isOffline);

  const sortedSeasons: BaseItemDto[] = useMemo(
    () =>
      [...(seasons ?? [])].sort(
        (a: BaseItemDto, b: BaseItemDto) =>
          Number(a.IndexNumber) - Number(b.IndexNumber),
      ),
    [seasons],
  );

  // Compute the active season synchronously from seasons + linked/remembered
  // target (no useEffect null -> season state bounce).
  const selectedSeason = useMemo<BaseItemDto | undefined>(() => {
    if (!sortedSeasons.length) return undefined;
    if (requestedSeasonId) {
      const byId = sortedSeasons.find((s) => s.Id === requestedSeasonId);
      if (byId) return byId;
    }
    if (requestedSeason !== undefined) {
      const byIdx = sortedSeasons.find(
        (s) => s.IndexNumber === requestedSeason,
      );
      if (byIdx) return byIdx;
    }
    if (rememberedSeason !== undefined) {
      const byRemembered = sortedSeasons.find(
        (s) =>
          Number(s.IndexNumber) === Number(rememberedSeason) ||
          s.Name === rememberedSeason,
      );
      if (byRemembered) return byRemembered;
    }
    return (
      sortedSeasons.find((s) => s.IndexNumber === 1) ??
      sortedSeasons.find((s) => s.IndexNumber === 0) ??
      sortedSeasons[0]
    );
  }, [sortedSeasons, requestedSeasonId, requestedSeason, rememberedSeason]);

  const selectSeason = useCallback(
    (season: BaseItemDto) => {
      if (!item.Id) return;
      setUserSwitchedSeason(true);
      setRequestedSeason(undefined);
      setRequestedSeasonId(undefined);
      onInitialSeasonUsed?.();
      setSeasonIndexState((prev) => ({
        ...prev,
        [item.Id!]: season.IndexNumber ?? season.Name,
      }));
    },
    [item.Id, onInitialSeasonUsed, setSeasonIndexState],
  );

  // Once a linked season has been resolved against the season list, persist it
  // into seasonIndexAtom so a later remount keeps it (and clear the one-shot
  // link target without causing any selection bounce).
  useEffect(() => {
    if (!sortedSeasons.length) return;
    if (requestedSeason === undefined && requestedSeasonId === undefined)
      return;
    setRequestedSeason(undefined);
    setRequestedSeasonId(undefined);
    onInitialSeasonUsed?.();
    const matched =
      (requestedSeasonId
        ? sortedSeasons.find((s) => s.Id === requestedSeasonId)
        : undefined) ??
      (requestedSeason !== undefined
        ? sortedSeasons.find((s) => s.IndexNumber === requestedSeason)
        : undefined);
    if (matched && item.Id) {
      setSeasonIndexState((prev) => ({
        ...prev,
        [item.Id!]: matched.IndexNumber ?? matched.Name,
      }));
    }
  }, [
    sortedSeasons,
    requestedSeason,
    requestedSeasonId,
    item.Id,
    onInitialSeasonUsed,
    setSeasonIndexState,
  ]);

  useEffect(() => {
    if (selectedSeason) onSeasonChange?.(selectedSeason);
  }, [selectedSeason, onSeasonChange]);

  // Online: when opened from a Season card (`requestedSeasonId`), we already
  // know the exact seasonId on Render 1 and fetch immediately in RTT 1.
  const effectiveSeasonId: string | null = isOffline
    ? null
    : (selectedSeason?.Id ?? requestedSeasonId ?? null);

  // For offline mode, we use season index number instead of ID
  const selectedSeasonNumber = useMemo(() => {
    if (!isOffline) return null;
    return selectedSeason?.IndexNumber ?? null;
  }, [isOffline, selectedSeason]);

  // Parallel RTT-1 fetch by season number when no route `seasonId` is present:
  // runs alongside `seasons` (or adopts `prefetchItemRoute`'s in-flight fetch)
  // and seeds `seasonEpisodesQueryKey(seriesId, actualSeasonId)` on resolve so
  // there is ZERO 2nd RTT. Gracefully falls back to `effectiveSeasonId` if the
  // show starts on Season 0 or Season 2.
  const speculativeSeasonNumber = useMemo<number | undefined>(() => {
    if (isOffline || requestedSeasonId || userSwitchedSeason) return undefined;
    if (requestedSeason !== undefined) return requestedSeason;
    if (typeof rememberedSeason === "number" && !Number.isNaN(rememberedSeason))
      return rememberedSeason;
    if (
      typeof rememberedSeason === "string" &&
      rememberedSeason.trim() !== "" &&
      !Number.isNaN(Number(rememberedSeason))
    ) {
      return Number(rememberedSeason);
    }
    if (rememberedSeason === undefined) return 1;
    return undefined;
  }, [
    isOffline,
    requestedSeasonId,
    userSwitchedSeason,
    requestedSeason,
    rememberedSeason,
  ]);

  const speculativeKey = seasonNumberEpisodesQueryKey(
    item.Id,
    speculativeSeasonNumber,
  );
  const hasSpeculativeQuery =
    speculativeSeasonNumber !== undefined &&
    queryClient.getQueryState(speculativeKey) !== undefined;
  const hasCachedById =
    !isOffline &&
    !!effectiveSeasonId &&
    queryClient.getQueryData(
      seasonEpisodesQueryKey(item.Id, effectiveSeasonId),
    ) !== undefined;
  const matchesSpeculative = selectedSeason
    ? selectedSeason.IndexNumber === speculativeSeasonNumber
    : seasonsPending;
  const speculativeEnabled =
    !isOffline &&
    !requestedSeasonId &&
    !userSwitchedSeason &&
    !hasCachedById &&
    speculativeSeasonNumber !== undefined &&
    matchesSpeculative &&
    (seasonsPending || hasSpeculativeQuery) &&
    !!api &&
    !!user?.Id &&
    !!item.Id;

  const speculativeQuery = useQuery<BaseItemDto[]>({
    queryKey: speculativeKey,
    queryFn: async (context) => {
      if (!api || !user?.Id || !item.Id || speculativeSeasonNumber == null) {
        return [];
      }
      const items = await fetchSeasonEpisodes({
        api,
        userId: user.Id,
        seriesId: item.Id,
        season: speculativeSeasonNumber,
        signal: context.signal,
      });
      // Immediately seed the canonical seasonId cache key so SeasonPicker and
      // SeasonEpisodesCarousel share the exact same entry with zero 2nd RTT.
      const resolvedSeasonId = numberedSeasonId(items, speculativeSeasonNumber);
      if (resolvedSeasonId) {
        queryClient.setQueryData(
          seasonEpisodesQueryKey(item.Id, resolvedSeasonId),
          items,
        );
      }
      return items;
    },
    staleTime: Freshness.progression,
    enabled: speculativeEnabled,
  });

  // Also seed when speculativeQuery was already resolved by tap-time prefetch
  // or when the confirmed season genuinely has 0 episodes.
  useEffect(() => {
    if (
      isOffline ||
      !item.Id ||
      speculativeQuery.status !== "success" ||
      !speculativeQuery.data
    ) {
      return;
    }
    if (speculativeSeasonNumber == null) return;
    // An empty list names no season: it belongs to the selected one
    const targetId =
      speculativeQuery.data.length === 0
        ? selectedSeason?.IndexNumber === speculativeSeasonNumber
          ? selectedSeason?.Id
          : undefined
        : numberedSeasonId(speculativeQuery.data, speculativeSeasonNumber);
    if (!targetId) return;
    const byIdKey = seasonEpisodesQueryKey(item.Id, targetId);
    if (queryClient.getQueryData(byIdKey) === undefined) {
      queryClient.setQueryData(byIdKey, speculativeQuery.data);
    }
  }, [
    isOffline,
    item.Id,
    speculativeQuery.status,
    speculativeQuery.data,
    selectedSeason?.Id,
    selectedSeason?.IndexNumber,
    speculativeSeasonNumber,
    queryClient,
  ]);

  const waitingOnSpeculative = speculativeEnabled && speculativeQuery.isPending;
  const seededSpeculativeData =
    !isOffline &&
    speculativeEnabled &&
    speculativeQuery.status === "success" &&
    speculativeQuery.data &&
    selectedSeason &&
    speculativeSeasonNumber !== undefined &&
    selectedSeason.IndexNumber === speculativeSeasonNumber &&
    (speculativeQuery.data.length === 0 ||
      numberedSeasonId(speculativeQuery.data, speculativeSeasonNumber) ===
        selectedSeason.Id)
      ? speculativeQuery.data
      : undefined;

  const {
    data: episodesById,
    isPending: isPendingById,
    isLoading: episodesLoadingById,
  } = useQuery({
    // Online, the episode page's strip reads this same entry
    queryKey: isOffline
      ? ["episodes", item.Id, selectedSeasonNumber, isOffline, offlineRevision]
      : seasonEpisodesQueryKey(item.Id, effectiveSeasonId),
    queryFn: async (context) => {
      if (isOffline) {
        return getDownloadedEpisodesForSeason(
          getDownloadedItems(),
          item.Id!,
          selectedSeasonNumber!,
        );
      }

      if (!api || !user?.Id || !item.Id || !effectiveSeasonId) {
        return [];
      }

      return fetchSeasonEpisodes({
        api,
        userId: user.Id,
        seriesId: item.Id,
        seasonId: effectiveSeasonId,
        // Switching season, or leaving the page, cancels a list still on
        // its way
        signal: context.signal,
      });
    },
    initialData: seededSpeculativeData,
    initialDataUpdatedAt: seededSpeculativeData
      ? speculativeQuery.dataUpdatedAt
      : undefined,
    // Short, so new episodes and progress from another device show on return
    staleTime: isOffline ? Infinity : Freshness.progression,
    enabled: isOffline
      ? !!item.Id && selectedSeasonNumber !== null
      : !!api &&
        !!user?.Id &&
        !!item.Id &&
        !!effectiveSeasonId &&
        !waitingOnSpeculative,
  });

  // While `seasons` is still pending, only display a non-empty speculative
  // result so a show starting on Season 0 or Season 2 never flashes an empty
  // state before falling back to its real first season.
  const usableSpeculativeEpisodes =
    speculativeEnabled && speculativeQuery.data
      ? !seasonsPending
        ? selectedSeason &&
          speculativeSeasonNumber !== undefined &&
          selectedSeason.IndexNumber === speculativeSeasonNumber
          ? speculativeQuery.data
          : undefined
        : speculativeQuery.data.length > 0
          ? speculativeQuery.data
          : undefined
      : undefined;

  const episodes = episodesById ?? usableSpeculativeEpisodes;
  // Rows asked for by season NUMBER can belong to another season: two seasons
  // may share a number. They may be shown, but the season's Download and Played
  // buttons wait for the list of the season itself.
  const seasonConfirmed = episodesById !== undefined;
  const isPending =
    episodes !== undefined
      ? false
      : waitingOnSpeculative
        ? true
        : isPendingById;
  const episodesLoading =
    episodesLoadingById || (speculativeEnabled && speculativeQuery.isLoading);

  // The list (and the page head it carries) is rebuilt when the viewer moves
  // from one season to another, which opens the new season at the top. Track
  // the last non-null season in a ref so the initial `null -> firstSeason`
  // resolution never triggers a synchronous render-time `setState` bounce.
  const shownSeason = isOffline ? selectedSeasonNumber : effectiveSeasonId;
  const prevNonNullSeasonRef = useRef<string | number | null>(shownSeason);
  const seasonSwitchesRef = useRef(0);
  if (shownSeason !== null) {
    if (
      prevNonNullSeasonRef.current !== null &&
      prevNonNullSeasonRef.current !== shownSeason
    ) {
      seasonSwitchesRef.current += 1;
    }
    prevNonNullSeasonRef.current = shownSeason;
  }
  const seasonSwitches = seasonSwitchesRef.current;

  const seasonSettled = isSeasonSettled({
    seasonsPending,
    seasonCount: sortedSeasons.length,
    seasonChosen:
      !!selectedSeason ||
      rememberedSeason !== undefined ||
      requestedSeason !== undefined ||
      !!requestedSeasonId,
    seasonFound: shownSeason !== null,
    episodesPending: isPending,
  });

  // The show page is complete once BOTH real show details (`seasonActionsReady`)
  // AND the visible season's episodes (or settled empty/failed season) are here.
  useNavTimingStage(
    "series",
    item.Id,
    "full",
    Boolean(seasonActionsReady && (episodes || seasonSettled)),
  );

  // An effect runs after the commit that put the episode rows on screen
  useEffect(() => {
    if (seasonSettled) onSeasonShown?.();
  }, [seasonSettled, onSeasonShown]);

  const insets = useSafeAreaInsets();
  const scrollOffset = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollOffset.value = event.contentOffset.y;
  });
  // The footer (More Like This) holds its request until scrolled near. It
  // waits for the season first: while the episodes are loading the footer
  // sits right under the header and would look near on every show.
  const nearScreen = useNearScreenScroll(scrollOffset, seasonSettled);
  const backdropStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: interpolate(
          scrollOffset.value,
          [-210, 0, 210],
          [-105, 0, 157.5],
        ),
      },
      { scale: interpolate(scrollOffset.value, [-210, 0, 210], [2, 1, 1]) },
    ],
  }));
  // A rebuilt list starts at the top, so the backdrop's parallax does too
  useEffect(() => {
    scrollOffset.value = 0;
  }, [seasonSwitches, scrollOffset]);

  const handlePlayEpisode = useCallback(
    (episode: BaseItemDto) => {
      if (!episode.Id) return;
      void playMedia(
        {
          itemId: episode.Id,
          offline: isOffline,
          playbackPositionTicks: episode.UserData?.PlaybackPositionTicks ?? 0,
        },
        { item: episode },
      );
    },
    [playMedia, isOffline],
  );

  // One pill column for the season, wide enough for its longest range
  const pillColumnWidth = useMemo(
    () =>
      getEpisodePillColumnWidth(
        (episodes ?? []).map((episode) => getEpisodePillLabel(episode, t)),
      ),
    [episodes, t],
  );
  const renderEpisode = useCallback<ListRenderItem<BaseItemDto>>(
    ({ item: episode }) => (
      <EpisodeRow
        episode={episode}
        current={!!currentEpisodeId && episode.Id === currentEpisodeId}
        pillColumnWidth={pillColumnWidth}
        onPlay={handlePlayEpisode}
      />
    ),
    [currentEpisodeId, pillColumnWidth, handlePlayEpisode],
  );

  const openSeasonMenu = useCallback(() => {
    showModal(
      <NeonListMenu
        title={t("item_card.seasons")}
        accent={NeonBoard.show}
        options={sortedSeasons.map((season) => ({
          value: season.Id ?? String(season.IndexNumber),
          title:
            season.Name || `${t("item_card.season")} ${season.IndexNumber}`,
        }))}
        selection={selectedSeason?.Id ?? String(selectedSeason?.IndexNumber)}
        onSelect={(value) => {
          const season = sortedSeasons.find(
            (s) => (s.Id ?? String(s.IndexNumber)) === value,
          );
          if (season) selectSeason(season);
        }}
        onClose={hideModal}
      />,
      { menu: true },
    );
  }, [showModal, hideModal, t, sortedSeasons, selectedSeason, selectSeason]);

  const seasonControlsValue = useMemo<SeasonControlsContextValue>(
    () => ({
      seasonsCount: sortedSeasons.length,
      selectedSeason,
      openSeasonMenu,
      episodes,
      isOffline,
      seasonActionsReady: seasonActionsReady && seasonConfirmed,
      loading: seasonsLoading || episodesLoading,
    }),
    [
      sortedSeasons.length,
      selectedSeason,
      openSeasonMenu,
      episodes,
      isOffline,
      seasonActionsReady,
      seasonConfirmed,
      seasonsLoading,
      episodesLoading,
    ],
  );

  const header = useMemo(
    () => (
      <View>
        <NearScreenAnchor anchor={nearScreen.anchor} />
        <Animated.View style={[BACKDROP_CONTAINER_STYLE, backdropStyle]}>
          {headerImage}
        </Animated.View>
        <View style={OVERLAP_CONTAINER_STYLE}>
          <LinearGradient
            colors={Scrims.backdrop}
            locations={Scrims.backdropLocations}
            style={BACKDROP_GRADIENT_STYLE}
          />
          <View style={STAGE_UNDERLAY_STYLE} />
          {pageHeader}
          <SectionHeader
            title={t("item_card.seasons")}
            accent={NeonBoard.show}
          />
          <SeasonControlsBar />
        </View>
      </View>
    ),
    [nearScreen.anchor, backdropStyle, headerImage, pageHeader, t],
  );

  const footerElement = useMemo(
    () => (pageFooter ? <View>{pageFooter}</View> : null),
    [pageFooter],
  );

  const emptyElement = useMemo(
    () =>
      !isPending && !seasonsPending ? (
        <View style={{ paddingHorizontal: Sizes.gutter, paddingVertical: 16 }}>
          <Text variant='meta' muted>
            {t("item_card.no_episodes_for_this_season")}
          </Text>
        </View>
      ) : null,
    [isPending, seasonsPending, t],
  );

  const listContentStyle = useMemo(
    () => ({ paddingBottom: insets.bottom + 32 }),
    [insets.bottom],
  );

  return (
    <View style={{ flex: 1 }}>
      <NearScreenProvider value={nearScreen.value}>
        <SeasonControlsContext.Provider value={seasonControlsValue}>
          <AnimatedEpisodes
            key={seasonSwitches}
            data={isPending ? EMPTY_EPISODES : (episodes ?? EMPTY_EPISODES)}
            keyExtractor={episodeKeyExtractor}
            renderItem={renderEpisode}
            extraData={pillColumnWidth}
            ListHeaderComponent={header}
            ListFooterComponent={footerElement}
            ListEmptyComponent={emptyElement}
            drawDistance={128}
            overrideProps={EPISODES_OVERRIDE_PROPS}
            onScroll={onScroll}
            onContentSizeChange={nearScreen.onContentSizeChange}
            scrollEventThrottle={16}
            contentContainerStyle={listContentStyle}
          />
        </SeasonControlsContext.Provider>
      </NearScreenProvider>
    </View>
  );
};
