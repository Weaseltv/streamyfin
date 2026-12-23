import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import { getLiveTvApi } from "@jellyfin/sdk/lib/utils/api";
import { useAtomValue } from "jotai";
import type React from "react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import Animated, {
  useAnimatedScrollHandler,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  NearScreenAnchor,
  NearScreenProvider,
  useNearScreen,
  useNearScreenScroll,
} from "@/components/common/NearScreen";
import { ScrollingCollectionList } from "@/components/home/ScrollingCollectionList";
import { NeonBoard } from "@/constants/Colors";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useFocusNavTimingStage } from "@/utils/navTiming";

const TVLiveTVPage = Platform.isTV
  ? (require("@/components/livetv/TVLiveTVPage")
      .TVLiveTVPage as typeof import("@/components/livetv/TVLiveTVPage").TVLiveTVPage)
  : null;

/** What is on changes by the minute. */
const ON_NOW_STALE_MS = 60 * 1000;
const NEAR_PLACEHOLDER_STYLE = { minHeight: 1 } as const;
const RAILS_CONTAINER_STYLE = {
  flexDirection: "column" as const,
  gap: 8,
};

function NearScreenRail(
  props: React.ComponentProps<typeof ScrollingCollectionList>,
) {
  const { ref, onLayout, near } = useNearScreen();
  return (
    <Animated.View
      ref={ref}
      onLayout={onLayout}
      collapsable={false}
      style={near ? undefined : NEAR_PLACEHOLDER_STYLE}
    >
      {near ? <ScrollingCollectionList {...props} /> : null}
    </Animated.View>
  );
}

export default function page() {
  if (Platform.isTV && TVLiveTVPage) {
    return <TVLiveTVPage />;
  }

  return <MobileLiveTVPrograms />;
}

function MobileLiveTVPrograms() {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const [onNowSettled, setOnNowSettled] = useState(false);
  const [showsSettled, setShowsSettled] = useState(false);
  const [moviesSettled, setMoviesSettled] = useState(false);

  const handleOnNowSettled = useCallback(() => setOnNowSettled(true), []);
  const handleShowsSettled = useCallback(() => setShowsSettled(true), []);
  const handleMoviesSettled = useCallback(() => setMoviesSettled(true), []);

  const topRowsSettled = onNowSettled && showsSettled && moviesSettled;

  useFocusNavTimingStage("livetv", "livetv", "content", onNowSettled);
  useFocusNavTimingStage("livetv", "livetv", "full", topRowsSettled);

  const scrollOffset = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollOffset.value = event.contentOffset.y;
  });
  const nearScreen = useNearScreenScroll(scrollOffset, topRowsSettled);

  const userId = user?.Id;
  const basePath = api?.basePath;

  const recommendedKey = useMemo(
    () => ["livetv", basePath, userId, "recommended"] as const,
    [basePath, userId],
  );
  const showsKey = useMemo(
    () => ["livetv", basePath, userId, "shows"] as const,
    [basePath, userId],
  );
  const moviesKey = useMemo(
    () => ["livetv", basePath, userId, "movies"] as const,
    [basePath, userId],
  );
  const sportsKey = useMemo(
    () => ["livetv", basePath, userId, "sports"] as const,
    [basePath, userId],
  );
  const kidsKey = useMemo(
    () => ["livetv", basePath, userId, "kids"] as const,
    [basePath, userId],
  );
  const newsKey = useMemo(
    () => ["livetv", basePath, userId, "news"] as const,
    [basePath, userId],
  );

  const loadRecommended = useCallback(
    async ({ signal }: { signal: AbortSignal }) => {
      if (!api || !userId) return [] as BaseItemDto[];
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
    [api, userId],
  );

  const loadShows = useCallback(
    async ({ signal }: { signal: AbortSignal }) => {
      if (!api || !userId) return [] as BaseItemDto[];
      const res = await getLiveTvApi(api).getLiveTvPrograms(
        {
          userId,
          hasAired: false,
          limit: 9,
          isMovie: false,
          isSeries: true,
          isSports: false,
          isNews: false,
          isKids: false,
          imageTypeLimit: 1,
          enableTotalRecordCount: false,
          fields: ["ChannelInfo", "PrimaryImageAspectRatio"],
          enableImageTypes: ["Primary", "Thumb", "Backdrop"],
        },
        { signal },
      );
      return res.data.Items || [];
    },
    [api, userId],
  );

  const loadMovies = useCallback(
    async ({ signal }: { signal: AbortSignal }) => {
      if (!api || !userId) return [] as BaseItemDto[];
      const res = await getLiveTvApi(api).getLiveTvPrograms(
        {
          userId,
          hasAired: false,
          limit: 9,
          isMovie: true,
          imageTypeLimit: 1,
          enableTotalRecordCount: false,
          fields: ["ChannelInfo"],
          enableImageTypes: ["Primary", "Thumb", "Backdrop"],
        },
        { signal },
      );
      return res.data.Items || [];
    },
    [api, userId],
  );

  const loadSports = useCallback(
    async ({ signal }: { signal: AbortSignal }) => {
      if (!api || !userId) return [] as BaseItemDto[];
      const res = await getLiveTvApi(api).getLiveTvPrograms(
        {
          userId,
          hasAired: false,
          limit: 9,
          isSports: true,
          imageTypeLimit: 1,
          enableTotalRecordCount: false,
          fields: ["ChannelInfo"],
          enableImageTypes: ["Primary", "Thumb", "Backdrop"],
        },
        { signal },
      );
      return res.data.Items || [];
    },
    [api, userId],
  );

  const loadKids = useCallback(
    async ({ signal }: { signal: AbortSignal }) => {
      if (!api || !userId) return [] as BaseItemDto[];
      const res = await getLiveTvApi(api).getLiveTvPrograms(
        {
          userId,
          hasAired: false,
          limit: 9,
          isKids: true,
          imageTypeLimit: 1,
          enableTotalRecordCount: false,
          fields: ["ChannelInfo"],
          enableImageTypes: ["Primary", "Thumb", "Backdrop"],
        },
        { signal },
      );
      return res.data.Items || [];
    },
    [api, userId],
  );

  const loadNews = useCallback(
    async ({ signal }: { signal: AbortSignal }) => {
      if (!api || !userId) return [] as BaseItemDto[];
      const res = await getLiveTvApi(api).getLiveTvPrograms(
        {
          userId,
          hasAired: false,
          limit: 9,
          isNews: true,
          imageTypeLimit: 1,
          enableTotalRecordCount: false,
          fields: ["ChannelInfo"],
          enableImageTypes: ["Primary", "Thumb", "Backdrop"],
        },
        { signal },
      );
      return res.data.Items || [];
    },
    [api, userId],
  );

  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left,
      paddingRight: insets.right,
      paddingBottom: 16,
      paddingTop: 8,
    }),
    [insets.left, insets.right],
  );

  return (
    <Animated.ScrollView
      nestedScrollEnabled
      contentInsetAdjustmentBehavior='automatic'
      key={"home"}
      onScroll={onScroll}
      scrollEventThrottle={16}
      onContentSizeChange={nearScreen.onContentSizeChange}
      contentContainerStyle={contentContainerStyle}
    >
      <NearScreenAnchor anchor={nearScreen.anchor} />
      <NearScreenProvider value={nearScreen.value}>
        <View style={RAILS_CONTAINER_STYLE}>
          <ScrollingCollectionList
            queryKey={recommendedKey}
            title={t("live_tv.on_now")}
            queryFn={loadRecommended}
            orientation='horizontal'
            accent={NeonBoard.green}
            onSettled={handleOnNowSettled}
            staleTime={ON_NOW_STALE_MS}
          />
          <ScrollingCollectionList
            queryKey={showsKey}
            title={t("live_tv.shows")}
            queryFn={loadShows}
            orientation='horizontal'
            accent={NeonBoard.green}
            onSettled={handleShowsSettled}
          />
          <ScrollingCollectionList
            queryKey={moviesKey}
            title={t("live_tv.movies")}
            queryFn={loadMovies}
            orientation='horizontal'
            accent={NeonBoard.green}
            onSettled={handleMoviesSettled}
          />
          <NearScreenRail
            queryKey={sportsKey}
            title={t("live_tv.sports")}
            queryFn={loadSports}
            orientation='horizontal'
            accent={NeonBoard.green}
          />
          <NearScreenRail
            queryKey={kidsKey}
            title={t("live_tv.for_kids")}
            queryFn={loadKids}
            orientation='horizontal'
            accent={NeonBoard.green}
          />
          <NearScreenRail
            queryKey={newsKey}
            title={t("live_tv.news")}
            queryFn={loadNews}
            orientation='horizontal'
            accent={NeonBoard.green}
          />
        </View>
      </NearScreenProvider>
    </Animated.ScrollView>
  );
}
