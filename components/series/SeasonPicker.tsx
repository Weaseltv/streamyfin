import { Feather } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList, type ListRenderItem } from "@shopify/flash-list";
import { useQuery } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { atom, useAtom } from "jotai";
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { TouchableOpacity, View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
import type { SeasonIndexState } from "@/components/series/SeasonDropdown";
import { NeonBoard } from "@/constants/Colors";
import { Scrims, Sizes } from "@/constants/neon";
import { useSeriesSeasons } from "@/hooks/useSeriesSeasons";
import { useDownload } from "@/providers/DownloadProvider";
import { useGlobalModal } from "@/providers/GlobalModalProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { getDownloadedEpisodesForSeason } from "@/utils/downloads/offline-series";
import { getEpisodePillColumnWidth } from "@/utils/episodePill";
import { useNavTimingStage } from "@/utils/navTiming";
import {
  fetchSeasonEpisodes,
  seasonEpisodesQueryKey,
} from "@/utils/query/seasonEpisodes";
import { isSeasonSettled } from "@/utils/seasonSettled";
import { Text } from "../common/Text";
import { DownloadItems } from "../DownloadItem";
import { PlayedStatus } from "../PlayedStatus";

type Props = {
  item: BaseItemDto;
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
   * season to draw. The show page holds its whole-show request until then.
   */
  onSeasonShown?: () => void;
  /**
   * False while `item` is a tapped card standing in for the show: the
   * season's Download and Played buttons wait for the show's own details.
   */
  seasonActionsReady?: boolean;
  /** The season on screen, once known and whenever it changes. */
  onSeasonChange?: (season: BaseItemDto) => void;
};

const AnimatedEpisodes = Animated.createAnimatedComponent(
  FlashList<BaseItemDto>,
);

export const seasonIndexAtom = atom<SeasonIndexState>({});

export const SeasonPicker: React.FC<Props> = ({
  item,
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
  const [api] = useAtom(apiAtom);
  const [user] = useAtom(userAtom);
  const [seasonIndexState, setSeasonIndexState] = useAtom(seasonIndexAtom);
  const { t } = useTranslation();
  const isOffline = useOfflineMode();
  const { getDownloadedItems, downloadedItems } = useDownload();
  const { showModal, hideModal } = useGlobalModal();

  // The season this show was left on, for visits that name none
  const rememberedSeason = useMemo(
    () => seasonIndexState[item.Id ?? ""],
    [item.Id, seasonIndexState],
  );
  // A season the link names (a Season card opens its show at that season)
  // wins over the remembered one. Before, a show last left on Season 2 kept
  // opening at Season 2 from its Season 4 card. Held until the season list
  // has been checked for it; from then on the remembered season (now the
  // linked one, or whatever the viewer picks) is the choice.
  const [requestedSeason, setRequestedSeason] = useState(() =>
    initialSeasonIndex !== undefined && !Number.isNaN(initialSeasonIndex)
      ? initialSeasonIndex
      : undefined,
  );
  const seasonIndex = requestedSeason ?? rememberedSeason;

  // Online queries must not depend on the download count: see series/[id].
  const offlineRevision = isOffline ? downloadedItems.length : 0;

  // The show page starts this same request alongside the show's own
  const {
    data: seasons,
    isPending: seasonsPending,
    isLoading: seasonsLoading,
  } = useSeriesSeasons(item.Id, isOffline);

  const selectedSeasonId: string | null = useMemo(() => {
    const season: BaseItemDto = seasons?.find(
      (s: BaseItemDto) =>
        s.IndexNumber === seasonIndex || s.Name === seasonIndex,
    );

    if (!season?.Id) return null;

    return season.Id!;
  }, [seasons, seasonIndex]);

  // For offline mode, we use season index number instead of ID
  const selectedSeasonNumber = useMemo(() => {
    if (!isOffline) return null;
    const season = seasons?.find(
      (s: BaseItemDto) =>
        s.IndexNumber === seasonIndex || s.Name === seasonIndex,
    );
    return season?.IndexNumber ?? null;
  }, [isOffline, seasons, seasonIndex]);

  const {
    data: episodes,
    isPending,
    isLoading: episodesLoading,
  } = useQuery({
    // Online, the episode page's strip reads this same entry
    queryKey: isOffline
      ? ["episodes", item.Id, selectedSeasonNumber, isOffline, offlineRevision]
      : seasonEpisodesQueryKey(item.Id, selectedSeasonId),
    queryFn: async (context) => {
      if (isOffline) {
        return getDownloadedEpisodesForSeason(
          getDownloadedItems(),
          item.Id!,
          selectedSeasonNumber!,
        );
      }

      if (!api || !user?.Id || !item.Id || !selectedSeasonId) {
        return [];
      }

      return fetchSeasonEpisodes({
        api,
        userId: user.Id,
        seriesId: item.Id,
        seasonId: selectedSeasonId,
        // Switching season, or leaving the page, cancels a list still on
        // its way
        signal: context.signal,
      });
    },
    staleTime: isOffline ? Infinity : 0,
    enabled: isOffline
      ? !!item.Id && selectedSeasonNumber !== null
      : !!api && !!user?.Id && !!item.Id && !!selectedSeasonId,
  });

  // The show page is complete once both real show details and the visible season's episodes are here
  useNavTimingStage(
    "series",
    item.Id,
    "full",
    Boolean(seasonActionsReady && episodes),
  );

  const sortedSeasons: BaseItemDto[] = useMemo(
    () =>
      [...(seasons ?? [])].sort(
        (a: BaseItemDto, b: BaseItemDto) =>
          Number(a.IndexNumber) - Number(b.IndexNumber),
      ),
    [seasons],
  );

  const selectedSeason = useMemo(
    () =>
      sortedSeasons.find(
        (s) =>
          Number(s.IndexNumber) === Number(seasonIndex) ||
          s.Name === seasonIndex,
      ),
    [sortedSeasons, seasonIndex],
  );

  const selectSeason = (season: BaseItemDto) => {
    if (!item.Id) return;
    setSeasonIndexState((prev) => ({
      ...prev,
      [item.Id!]: season.IndexNumber ?? season.Name,
    }));
  };

  // Pick the initial season once: the requested index, else the remembered
  // season, else season 1 / 0 / first.
  useEffect(() => {
    if (!sortedSeasons.length) return;
    if (requestedSeason !== undefined) {
      setRequestedSeason(undefined);
      onInitialSeasonUsed?.();
      const requested = sortedSeasons.find(
        (s) => s.IndexNumber === requestedSeason,
      );
      if (requested) {
        selectSeason(requested);
        return;
      }
    }
    if (rememberedSeason !== undefined) return;
    const fallback =
      sortedSeasons.find((s) => s.IndexNumber === 1) ??
      sortedSeasons.find((s) => s.IndexNumber === 0) ??
      sortedSeasons[0];
    selectSeason(fallback);
  }, [sortedSeasons, rememberedSeason, requestedSeason]);

  useEffect(() => {
    if (selectedSeason) onSeasonChange?.(selectedSeason);
  }, [selectedSeason, onSeasonChange]);

  // The list (and the page head it carries) is rebuilt when the viewer moves
  // from one season to another, which opens the new season at the top. It is
  // not rebuilt when the first season becomes known: keying the list on the
  // season id alone built the whole head twice on every visit, once while the
  // season list was loading and again when it arrived.
  const shownSeason = isOffline ? selectedSeasonNumber : selectedSeasonId;
  const [listSeason, setListSeason] = useState({
    season: shownSeason,
    switches: 0,
  });
  if (shownSeason !== null && shownSeason !== listSeason.season) {
    setListSeason({
      season: shownSeason,
      switches: listSeason.switches + (listSeason.season === null ? 0 : 1),
    });
  }

  const seasonSettled = isSeasonSettled({
    seasonsPending,
    seasonCount: sortedSeasons.length,
    seasonChosen: seasonIndex !== undefined,
    seasonFound: shownSeason !== null,
    episodesPending: isPending,
  });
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
  }, [listSeason.switches, scrollOffset]);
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
      />
    ),
    [currentEpisodeId, pillColumnWidth],
  );
  const header = (
    <View>
      <NearScreenAnchor anchor={nearScreen.anchor} />
      <Animated.View
        style={[
          { height: 210, backgroundColor: NeonBoard.stage },
          backdropStyle,
        ]}
      >
        {headerImage}
      </Animated.View>
      <View style={{ marginTop: -40 }}>
        <LinearGradient
          colors={Scrims.backdrop}
          locations={Scrims.backdropLocations}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: -170,
            height: 210,
          }}
        />
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 40,
            bottom: 0,
            backgroundColor: NeonBoard.stage,
          }}
        />
        {pageHeader}
        <SectionHeader title={t("item_card.seasons")} accent={NeonBoard.show} />
        <View
          className='flex flex-row items-center'
          style={{ paddingLeft: Sizes.gutter, paddingRight: 4, gap: 8 }}
        >
          {/* One trigger in place of the horizontal chip strip. With 18
            seasons the strip scrolled under the download and played icons
            and clipped whichever chips sat beneath them; a single trigger
            has a fixed width and never reaches them. It opens the list
            menu WeaselTV uses for playlists and groups. */}
          <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
            <TouchableOpacity
              accessibilityRole='button'
              accessibilityLabel={t("item_card.seasons")}
              disabled={sortedSeasons.length === 0}
              onPress={() =>
                showModal(
                  <NeonListMenu
                    title={t("item_card.seasons")}
                    accent={NeonBoard.show}
                    options={sortedSeasons.map((season) => ({
                      value: season.Id ?? String(season.IndexNumber),
                      title:
                        season.Name ||
                        `${t("item_card.season")} ${season.IndexNumber}`,
                    }))}
                    selection={
                      selectedSeason?.Id ?? String(selectedSeason?.IndexNumber)
                    }
                    onSelect={(value) => {
                      const season = sortedSeasons.find(
                        (s) => (s.Id ?? String(s.IndexNumber)) === value,
                      );
                      if (season) selectSeason(season);
                    }}
                    onClose={hideModal}
                  />,
                  { menu: true },
                )
              }
            >
              {/* Styled like the TV's season tabs: the chosen season in
                  red on the dark backing the TV puts behind buttons */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  height: Sizes.chip,
                  paddingLeft: 11,
                  paddingRight: 8,
                  borderWidth: 1,
                  borderColor: NeonBoard.show,
                  backgroundColor: "rgba(0,0,0,0.8)",
                  opacity: sortedSeasons.length === 0 ? 0.5 : 1,
                }}
              >
                <Text
                  variant='chip'
                  allowFontScaling={false}
                  numberOfLines={1}
                  style={{ color: NeonBoard.show, maxWidth: 200 }}
                >
                  {selectedSeason
                    ? selectedSeason.Name ||
                      `${t("item_card.season")} ${selectedSeason.IndexNumber}`
                    : t("item_card.seasons")}
                </Text>
                <Feather name='chevron-down' size={16} color={NeonBoard.show} />
              </View>
            </TouchableOpacity>
          </View>
          {episodes?.length && !isOffline && seasonActionsReady ? (
            <View className='flex flex-row items-center' style={{ gap: 4 }}>
              <DownloadItems
                title={t("item_card.download.download_season")}
                items={episodes || []}
                MissingDownloadIconComponent={() => (
                  <HeaderIcon
                    name='downloads'
                    size={20}
                    tintColor={NeonBoard.mid}
                  />
                )}
                DownloadedIconComponent={() => (
                  <HeaderIcon
                    name='downloaded'
                    tintColor={NeonBoard.green}
                    size={20}
                  />
                )}
              />
              <PlayedStatus items={episodes || []} />
            </View>
          ) : null}
        </View>
        <View style={{ marginTop: 10 }}>
          {/* Sweeps while a request is under way. A season list that failed
              leaves the episodes un-asked-for ("pending" for good), which
              must not read as loading. */}
          <LoadingLine
            accent={NeonBoard.show}
            active={seasonsLoading || episodesLoading}
          />
        </View>
      </View>
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      <NearScreenProvider value={nearScreen.value}>
        <AnimatedEpisodes
          key={listSeason.switches}
          data={isPending ? [] : (episodes ?? [])}
          keyExtractor={(episode) => episode.Id!}
          renderItem={renderEpisode}
          extraData={pillColumnWidth}
          ListHeaderComponent={header}
          ListFooterComponent={pageFooter ? <View>{pageFooter}</View> : null}
          ListEmptyComponent={
            !isPending ? (
              <View
                style={{ paddingHorizontal: Sizes.gutter, paddingVertical: 16 }}
              >
                <Text variant='meta' muted>
                  {t("item_card.no_episodes_for_this_season")}
                </Text>
              </View>
            ) : null
          }
          drawDistance={128}
          onScroll={onScroll}
          onContentSizeChange={nearScreen.onContentSizeChange}
          scrollEventThrottle={16}
          contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
        />
      </NearScreenProvider>
    </View>
  );
};
