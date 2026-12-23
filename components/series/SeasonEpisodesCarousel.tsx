import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { atom, useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  InteractionManager,
  Platform,
  TouchableOpacity,
  View,
  type ViewStyle,
} from "react-native";
import { prefetchServerImage } from "@/components/common/ServerImage";
import { RAIL_GAP } from "@/components/home/ItemCard";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import {
  downloadsRefreshAtom,
  useDownloadActions,
} from "@/providers/DownloadProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { getDownloadedEpisodesBySeasonId } from "@/utils/downloads/offline-series";
import { countEpisodes } from "@/utils/episodes";
import { markNavTap } from "@/utils/navTiming";
import { phoneSignal } from "@/utils/query/phoneSignal";
import {
  DETAIL_ITEM_FIELDS,
  fetchItemDetail,
  itemDetailQueryKey,
} from "@/utils/query/reusableItemMetadata";
import {
  fetchSeasonEpisodes,
  seasonEpisodesQueryKey,
} from "@/utils/query/seasonEpisodes";
import { holdTappedCard } from "@/utils/tappedCard";
import { titlePageArtworkUris } from "@/utils/titlePageArtwork";
import ContinueWatchingPoster from "../ContinueWatchingPoster";
import {
  HorizontalScroll,
  type HorizontalScrollRef,
} from "../common/HorizontalScroll";
import { SectionHeader } from "../common/SectionHeader";
import { ItemCardText } from "../ItemCardText";

interface Props {
  item?: BaseItemDto | null;
  loading?: boolean;
  style?: ViewStyle;
  containerStyle?: ViewStyle;
}

const zeroRevisionAtom = atom(0);

const episodeKeyExtractor = (ep: BaseItemDto, idx: number) =>
  ep.Id ?? String(idx);

export const SeasonEpisodesCarousel: React.FC<Props> = ({
  item,
  loading,
  style,
  containerStyle,
}) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const router = useRouter();
  const isOffline = useOfflineMode();
  const isFocused = useIsFocused();
  // Read the live (cached) downloads DB inside the query without subscribing
  // to background download progress ticks.
  const { getDownloadedItems } = useDownloadActions();

  const scrollRef = useRef<HorizontalScrollRef>(null);

  const scrollToIndex = useCallback((index: number) => {
    scrollRef.current?.scrollToIndex(index, -16);
  }, []);

  // Offline, a finished or removed download changes the list
  const offlineRevision = useAtomValue(
    isOffline ? downloadsRefreshAtom : zeroRevisionAtom,
  );

  const seasonId = item?.SeasonId;
  const seriesId = item?.SeriesId;
  const isKid = user?.Policy?.MaxParentalRating != null;

  // Online this is the show page's own list of the season, under the show
  // page's name for it. An episode opened from its show draws the strip from
  // what the show page already holds; opened from anywhere else, the request
  // it makes is the one the show page will reuse. The strip used to ask under
  // a name of its own, with five extra fields (descriptions among them) that
  // no card here draws.
  const { data: episodes, isPending } = useQuery<BaseItemDto[]>({
    queryKey: isOffline
      ? ["episodes", seasonId, isOffline, offlineRevision]
      : seasonEpisodesQueryKey(seriesId, seasonId),
    queryFn: async (context) => {
      if (isOffline) {
        return getDownloadedEpisodesBySeasonId(getDownloadedItems(), seasonId!);
      }
      if (!api || !user?.Id || !seriesId || !seasonId) return [];
      return fetchSeasonEpisodes({
        api,
        userId: user.Id,
        seriesId,
        seasonId,
        signal: phoneSignal(context, Platform.isTV),
      });
    },
    enabled: !!seasonId && (isOffline || (!!api && !!user?.Id && !!seriesId)),
    // A list the show page fetched a moment ago is not asked for again.
    // Progress changes do not wait for this: playback and mark-as-played
    // invalidate the list, which refetches it whatever its age.
    staleTime: isOffline ? 0 : Freshness.progression,
  });

  const currentIndex = useMemo(() => {
    if (item?.Type !== "Episode" || !item.Id) return -1;
    return episodes?.findIndex((ep) => ep.Id === item.Id) ?? -1;
  }, [episodes, item?.Id, item?.Type]);
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;

  // Idle-prefetch the immediately adjacent next episode (`currentIndex + 1`)
  // so tapping next in the strip is an instant ~20ms cache hit. Strictly gated
  // on adult online mobile while focused.
  const nextEpisode =
    !isOffline &&
    !Platform.isTV &&
    !isKid &&
    currentIndex >= 0 &&
    episodes &&
    currentIndex + 1 < episodes.length
      ? episodes[currentIndex + 1]
      : undefined;

  useEffect(() => {
    if (
      !isFocused ||
      isOffline ||
      Platform.isTV ||
      isKid ||
      !api ||
      !user?.Id ||
      !nextEpisode?.Id ||
      nextEpisode.LocationType === "Virtual" ||
      !onlineManager.isOnline()
    ) {
      return;
    }
    const nextId = nextEpisode.Id;
    const uid = user.Id;
    const key = itemDetailQueryKey(nextId, DETAIL_ITEM_FIELDS);
    if (queryClient.getQueryData(key) !== undefined) return;
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      if (cancelled || !onlineManager.isOnline()) return;
      void queryClient.prefetchQuery({
        queryKey: key,
        queryFn: ({ signal }) =>
          fetchItemDetail(api, uid, nextId, signal, DETAIL_ITEM_FIELDS, false),
        staleTime: Freshness.detail,
      });
      for (const uri of titlePageArtworkUris(api, nextEpisode)) {
        void prefetchServerImage(uri, api.basePath).catch(() => undefined);
      }
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [isFocused, isOffline, isKid, api, user?.Id, nextEpisode, queryClient]);

  // The strip moves to the current episode as soon as its cards are laid
  // out: the list reports that once, after its first cards are on screen.
  // It used to wait a fixed 400 ms after the episodes arrived.
  const laidOut = useRef(false);
  const onStripLaidOut = useCallback(() => {
    laidOut.current = true;
    if (currentIndexRef.current >= 0) scrollToIndex(currentIndexRef.current);
  }, [scrollToIndex]);
  // The current episode moved within a strip that is already laid out
  useEffect(() => {
    if (laidOut.current && currentIndex >= 0) scrollToIndex(currentIndex);
  }, [currentIndex, scrollToIndex]);

  const snapOffsets = useMemo(() => {
    const itemWidth = Sizes.thumb.w + RAIL_GAP;
    return episodes?.map((_, index) => index * itemWidth) || [];
  }, [episodes]);
  const episodeCount = useMemo(
    () => (episodes ? countEpisodes(episodes) : undefined),
    [episodes],
  );
  const { t } = useTranslation();

  const handleEpisodePress = useCallback(
    (target: BaseItemDto) => {
      if (!target.Id || target.Id === item?.Id) return;
      markNavTap({ pathname: "/items/page", params: { id: target.Id } });
      const card =
        isOffline || Platform.isTV ? undefined : holdTappedCard(target);
      if (
        !isOffline &&
        !Platform.isTV &&
        !isKid &&
        api &&
        user?.Id &&
        onlineManager.isOnline()
      ) {
        const targetId = target.Id;
        const uid = user.Id;
        void queryClient.prefetchQuery({
          queryKey: itemDetailQueryKey(targetId, DETAIL_ITEM_FIELDS),
          queryFn: ({ signal }) =>
            fetchItemDetail(
              api,
              uid,
              targetId,
              signal,
              DETAIL_ITEM_FIELDS,
              false,
            ),
          staleTime: Freshness.detail,
        });
        for (const uri of titlePageArtworkUris(api, target)) {
          void prefetchServerImage(uri, api.basePath).catch(() => undefined);
        }
      }
      router.setParams(
        card ? { id: target.Id, card } : { id: target.Id, card: undefined },
      );
    },
    [item?.Id, isOffline, isKid, api, user?.Id, queryClient, router],
  );

  const renderEpisode = useCallback(
    (_item: BaseItemDto) => (
      <TouchableOpacity
        key={_item.Id}
        onPress={() => handleEpisodePress(_item)}
        style={{
          width: Sizes.thumb.w,
          opacity: item?.Id === _item.Id ? 1 : 0.5,
        }}
      >
        <ContinueWatchingPoster item={_item} useEpisodePoster badge={null} />
        <ItemCardText item={_item} />
      </TouchableOpacity>
    ),
    [handleEpisodePress, item?.Id],
  );

  return (
    <View>
      <SectionHeader
        title={item?.SeasonName ?? t("item_card.season")}
        accent={NeonBoard.show}
        count={episodeCount}
      />
      <HorizontalScroll
        ref={scrollRef}
        data={episodes}
        keyExtractor={episodeKeyExtractor}
        extraData={item?.Id}
        loading={loading || isPending}
        onLoad={onStripLaidOut}
        style={style}
        containerStyle={containerStyle}
        renderItem={renderEpisode}
        snapToOffsets={snapOffsets}
        decelerationRate='fast'
      />
    </View>
  );
};
