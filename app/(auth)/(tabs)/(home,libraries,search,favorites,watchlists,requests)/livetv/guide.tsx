import { Ionicons } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getLiveTvApi } from "@jellyfin/sdk/lib/utils/api";
import {
  keepPreviousData,
  onlineManager,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useAtomValue, useStore } from "jotai";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, ScrollView, useWindowDimensions, View } from "react-native";
import Animated, {
  runOnJS,
  useAnimatedScrollHandler,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Chip } from "@/components/common/Chip";
import { useRequestItemActions } from "@/components/common/ItemActionSheetHost";
import { ItemImage } from "@/components/common/ItemImage";
import { LoadingLine } from "@/components/common/LoadingLine";
import { prefetchServerImage } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import { getItemNavigation } from "@/components/common/TouchableItemRouter";
import {
  GUIDE_HOUR_WIDTH,
  guideGridStart,
  HourHeader,
} from "@/components/livetv/HourHeader";
import {
  GUIDE_ROW_HEIGHT,
  LiveTVGuideRow,
} from "@/components/livetv/LiveTVGuideRow";
import { NeonBoard } from "@/constants/Colors";
import { glowOverline, Sizes } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { ImageWidths } from "@/utils/imageSizes";
import { markNavTap, useFocusNavTimingStage } from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import {
  groupProgramsByChannel,
  LIVE_TV_CHANNELS_LIMIT,
  LIVE_TV_GUIDE_PAGE_SIZE,
  LIVE_TV_INITIAL_WINDOW_HOURS,
  liveTvChannelsQuery,
  liveTvGuideProgramsQueryOptions,
  liveTvGuideTimeBucket,
} from "@/utils/query/liveTv";
import { holdTappedCard } from "@/utils/tappedCard";
import { titlePageArtworkUris } from "@/utils/titlePageArtwork";

const HOUR_HEIGHT = 30;
const CHANNEL_COLUMN = 64;
const ITEMS_PER_PAGE = LIVE_TV_GUIDE_PAGE_SIZE;

const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage } as const;
const CHANNEL_COL_STYLE = { width: CHANNEL_COLUMN } as const;
const CHANNEL_HEADER_STYLE = {
  height: HOUR_HEIGHT,
  justifyContent: "center",
  paddingLeft: Sizes.gutter,
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
} as const;
const CHANNEL_CELL_STYLE = {
  height: GUIDE_ROW_HEIGHT,
  paddingLeft: Sizes.gutter,
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
} as const;
const LOGO_BOX_STYLE = {
  width: 34,
  height: 22,
  borderWidth: 1,
  borderColor: NeonBoard.line2,
  backgroundColor: NeonBoard.inset,
  overflow: "hidden",
} as const;
const LOGO_IMAGE_STYLE = { width: "100%", height: "100%" } as const;
const NOW_DOT_STYLE = {
  position: "absolute",
  top: 0,
  left: -5,
  width: 12,
  height: 12,
  backgroundColor: NeonBoard.cyan,
} as const;
const NOW_GLOW_STYLE = glowOverline(NeonBoard.cyan);
const EMPTY_CHANNELS: BaseItemDto[] = [];

export default function LiveTvGuidePage() {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const store = useStore();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const router = useRouter();
  const isOffline = useOfflineMode();
  const from = useItemNavigationOrigin();
  const requestActions = useRequestItemActions();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  const [bucketKey] = useState(() => liveTvGuideTimeBucket());
  const [gridStart] = useState(() => guideGridStart());
  const [currentPage, setCurrentPage] = useState(1);
  // Start with a 6h EPG slice and expand to full day on horizontal scroll
  // (or immediately if fewer than 6h remain in the day).
  const [fullDay, setFullDay] = useState(() => {
    const endOfDay = new Date(gridStart.getTime());
    endOfDay.setHours(23, 59, 59, 999);
    return (
      gridStart.getTime() + LIVE_TV_INITIAL_WINDOW_HOURS * 3600_000 >=
      endOfDay.getTime()
    );
  });

  // Reuse the channel list prefetched in livetv/_layout.tsx (0ms warm hit)
  const { data: sharedChannels, isFetched: sharedChannelsFetched } = useQuery(
    liveTvChannelsQuery(api, user?.Id),
  );

  // Fallback for servers with >500 channels when paging past page 25
  const pageStartIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const needsOverflow = pageStartIndex >= LIVE_TV_CHANNELS_LIMIT;
  const { data: overflowChannels, isFetched: overflowChannelsFetched } =
    useQuery({
      queryKey: [
        "livetv",
        "channels-page",
        api?.basePath,
        user?.Id,
        currentPage,
      ],
      queryFn: async ({ signal }) => {
        const res = await getLiveTvApi(api!).getLiveTvChannels(
          {
            startIndex: pageStartIndex,
            limit: ITEMS_PER_PAGE,
            enableFavoriteSorting: true,
            userId: user?.Id,
            addCurrentProgram: false,
            enableUserData: false,
            enableImageTypes: ["Primary"],
            imageTypeLimit: 1,
          },
          { signal },
        );
        return res.data;
      },
      enabled: needsOverflow && !!api && !!user?.Id,
      staleTime: 10 * 60 * 1000,
    });

  const pageChannels = useMemo(() => {
    if (needsOverflow) {
      return overflowChannels?.Items ?? EMPTY_CHANNELS;
    }
    const items = sharedChannels?.Items;
    if (!items) return EMPTY_CHANNELS;
    return items.slice(pageStartIndex, pageStartIndex + ITEMS_PER_PAGE);
  }, [
    needsOverflow,
    overflowChannels?.Items,
    sharedChannels?.Items,
    pageStartIndex,
  ]);

  const channelsReady = needsOverflow
    ? overflowChannels !== undefined
    : sharedChannels !== undefined;
  const channelsFetched = needsOverflow
    ? overflowChannelsFetched
    : sharedChannelsFetched;

  const channelIds = useMemo(
    () =>
      pageChannels.map((c) => c.Id).filter((id): id is string => Boolean(id)),
    [pageChannels],
  );

  const nextPageChannelIds = useMemo(() => {
    const items = sharedChannels?.Items;
    if (!items) return [];
    const nextStart = currentPage * ITEMS_PER_PAGE;
    if (nextStart >= items.length) return [];
    return items
      .slice(nextStart, nextStart + ITEMS_PER_PAGE)
      .map((c) => c.Id)
      .filter((id): id is string => Boolean(id));
  }, [sharedChannels?.Items, currentPage]);

  const { data: programs } = useQuery({
    ...liveTvGuideProgramsQueryOptions(api, user?.Id, {
      bucketKey,
      page: currentPage,
      channelIds,
      gridStart,
      fullDay,
    }),
    placeholderData: keepPreviousData,
  });

  // Prefetch next page's initial EPG slice once the current page settles
  useEffect(() => {
    if (
      !api ||
      !user?.Id ||
      !programs ||
      nextPageChannelIds.length === 0 ||
      !onlineManager.isOnline()
    ) {
      return;
    }
    void queryClient.prefetchQuery(
      liveTvGuideProgramsQueryOptions(api, user.Id, {
        bucketKey,
        page: currentPage + 1,
        channelIds: nextPageChannelIds,
        gridStart,
        fullDay: false,
      }),
    );
  }, [
    api,
    user?.Id,
    programs,
    nextPageChannelIds,
    bucketKey,
    currentPage,
    gridStart,
    queryClient,
  ]);

  // Single O(N) grouping instead of O(channels * programs) per row
  const programsByChannel = useMemo(
    () => groupProgramsByChannel(programs?.Items),
    [programs?.Items],
  );

  // Nav-timing for Guide tab
  useFocusNavTimingStage(
    "livetv-guide",
    "guide",
    "content",
    pageChannels.length > 0 || (channelsFetched && pageChannels.length === 0),
  );
  useFocusNavTimingStage(
    "livetv-guide",
    "guide",
    "full",
    (pageChannels.length > 0 && programs !== undefined) ||
      (channelsFetched && pageChannels.length === 0),
  );

  // UI-thread scroll offset: rows read it in animated styles, so scrolling
  // the guide does not re-render them. Also expands 6h -> full day when scrolled.
  const scrollX = useSharedValue(0);
  const expandedFullDay = useSharedValue(fullDay);
  const expandFullDay = useCallback(() => {
    setFullDay(true);
  }, []);
  const expandThresholdX = Math.max(
    0,
    (LIVE_TV_INITIAL_WINDOW_HOURS - 2) * GUIDE_HOUR_WIDTH -
      (screenWidth - CHANNEL_COLUMN),
  );
  const onGuideScroll = useAnimatedScrollHandler(
    (e) => {
      scrollX.value = e.contentOffset.x;
      if (!expandedFullDay.value && e.contentOffset.x >= expandThresholdX) {
        expandedFullDay.value = true;
        runOnJS(expandFullDay)();
      }
    },
    [expandThresholdX, expandFullDay],
  );

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!isFocused) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(id);
  }, [isFocused]);

  const nowX = ((nowMs - gridStart.getTime()) / 3600000) * GUIDE_HOUR_WIDTH;
  const { t } = useTranslation();

  const handleNextPage = useCallback(() => {
    setCurrentPage((prev) => prev + 1);
  }, []);

  const handlePrevPage = useCallback(() => {
    setCurrentPage((prev) => Math.max(1, prev - 1));
  }, []);

  // Shared cell press/long-press handlers: replaces 500-800 TouchableItemRouter
  // instances while keeping markNavTap, holdTappedCard, prefetch & kid guard.
  const handleProgramPress = useCallback(
    (program: BaseItemDto) => {
      const navigation = getItemNavigation(program, from);
      markNavTap(navigation);
      const card =
        isOffline || Platform.isTV ? undefined : holdTappedCard(program);
      const currentApi = store.get(apiAtom);
      const currentUser = store.get(userAtom);
      if (!isOffline && !Platform.isTV && currentApi && currentUser) {
        prefetchItemRoute(queryClient, currentApi, currentUser, program, {
          isOffline,
          isTV: Platform.isTV,
        });
      }
      router.push(
        (card && "params" in navigation
          ? { ...navigation, params: { ...navigation.params, card } }
          : navigation) as any,
      );
      if (isOffline || Platform.isTV || !currentApi) return;
      for (const uri of titlePageArtworkUris(currentApi, program)) {
        void prefetchServerImage(uri, currentApi.basePath).catch(
          () => undefined,
        );
      }
    },
    [from, isOffline, queryClient, router, store],
  );

  const handleProgramLongPress = useCallback(
    (program: BaseItemDto) => {
      if (isPhoneKid(store.get(userAtom))) return;
      if (
        ["Movie", "Episode", "Series", "Season"].includes(program.Type ?? "")
      ) {
        requestActions({ item: program, isOffline });
      }
    },
    [isOffline, requestActions, store],
  );

  const isNextDisabled = useMemo(() => {
    if (!channelsReady) return true;
    if (needsOverflow) {
      return pageChannels.length < ITEMS_PER_PAGE;
    }
    const total =
      sharedChannels?.TotalRecordCount ?? sharedChannels?.Items?.length ?? 0;
    return currentPage * ITEMS_PER_PAGE >= total;
  }, [
    channelsReady,
    needsOverflow,
    pageChannels.length,
    sharedChannels?.TotalRecordCount,
    sharedChannels?.Items?.length,
    currentPage,
  ]);

  const scrollContentStyle = useMemo(
    () => ({
      paddingLeft: insets.left,
      paddingRight: insets.right,
      paddingBottom: 16,
    }),
    [insets.left, insets.right],
  );

  const horizontalScrollStyle = useMemo(
    () => ({ width: screenWidth - CHANNEL_COLUMN }),
    [screenWidth],
  );

  return (
    <View style={STAGE_STYLE}>
      <LoadingLine
        accent={NeonBoard.cyan}
        active={!channelsReady || (pageChannels.length > 0 && !programs)}
      />
      <ScrollView
        nestedScrollEnabled
        key={"home"}
        contentContainerStyle={scrollContentStyle}
      >
        <PageButtons
          currentPage={currentPage}
          onPrevPage={handlePrevPage}
          onNextPage={handleNextPage}
          isNextDisabled={isNextDisabled}
        />

        <View className='flex flex-row'>
          <View style={CHANNEL_COL_STYLE}>
            <View style={CHANNEL_HEADER_STYLE}>
              <Text variant='overline' muted allowFontScaling={false}>
                {t("live_tv.tabs.channels")}
              </Text>
            </View>
            {pageChannels.map((c, i) => (
              <View key={c.Id ?? i} style={CHANNEL_CELL_STYLE}>
                <Text
                  variant='numeral'
                  allowFontScaling={false}
                  numberOfLines={1}
                >
                  {c.ChannelNumber ?? pageStartIndex + i + 1}
                </Text>
                <View style={LOGO_BOX_STYLE}>
                  <ItemImage
                    style={LOGO_IMAGE_STYLE}
                    contentFit='contain'
                    item={c}
                    width={ImageWidths.channelLogo}
                    transition={0}
                  />
                </View>
              </View>
            ))}
          </View>
          <Animated.ScrollView
            style={horizontalScrollStyle}
            horizontal
            scrollEnabled
            scrollEventThrottle={16}
            onScroll={onGuideScroll}
          >
            <View className='flex flex-col'>
              <HourHeader height={HOUR_HEIGHT} gridStart={gridStart} />
              {pageChannels.map((c) => (
                <LiveTVGuideRow
                  channel={c}
                  programs={c.Id ? programsByChannel.get(c.Id) : undefined}
                  gridStart={gridStart}
                  key={c.Id}
                  scrollX={scrollX}
                  nowMs={nowMs}
                  onProgramPress={handleProgramPress}
                  onProgramLongPress={handleProgramLongPress}
                />
              ))}
              {/* The now-line: 2pt cyan with a 12 dot, from the header down. */}
              {nowX >= 0 ? (
                <View
                  pointerEvents='none'
                  style={[
                    {
                      position: "absolute",
                      left: nowX - 1,
                      top: HOUR_HEIGHT - 6,
                      bottom: 0,
                      width: 2,
                      backgroundColor: NeonBoard.cyan,
                    },
                    NOW_GLOW_STYLE,
                  ]}
                >
                  <View style={NOW_DOT_STYLE} />
                </View>
              ) : null}
            </View>
          </Animated.ScrollView>
        </View>
      </ScrollView>
    </View>
  );
}

interface PageButtonsProps {
  currentPage: number;
  onPrevPage: () => void;
  onNextPage: () => void;
  isNextDisabled: boolean;
}

const PageButtons: React.FC<PageButtonsProps> = React.memo(
  function PageButtons({
    currentPage,
    onPrevPage,
    onNextPage,
    isNextDisabled,
  }) {
    const { t } = useTranslation();
    return (
      <View
        className='flex flex-row justify-between items-center w-full'
        style={{ paddingHorizontal: Sizes.gutter, paddingVertical: 10 }}
      >
        <Chip
          label={t("live_tv.previous")}
          accent={NeonBoard.cyan}
          disabled={currentPage === 1}
          onPress={onPrevPage}
          icon={
            <Ionicons name='chevron-back' size={12} color={NeonBoard.text} />
          }
        />
        <Text variant='tally' accent={NeonBoard.cyan}>
          {t("live_tv.page", { page: currentPage })}
        </Text>
        <Chip
          label={t("live_tv.next")}
          accent={NeonBoard.cyan}
          disabled={isNextDisabled}
          onPress={onNextPage}
          caret={false}
          icon={
            <Ionicons name='chevron-forward' size={12} color={NeonBoard.text} />
          }
        />
      </View>
    );
  },
);
