import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getTvShowsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type Href, useLocalSearchParams } from "expo-router";
import { atom, useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { toast } from "sonner-native";
import {
  HEADER_ICON_SIZE,
  HeaderButtonGroup,
} from "@/components/common/HeaderButton";
import { HeaderIcon } from "@/components/common/HeaderIcon";
import { Image } from "@/components/common/ServerImage";
import { DownloadItems } from "@/components/DownloadItem";
import {
  SeriesButtonsPending,
  TitleDetailsFailed,
} from "@/components/item/TitleDetailsPending";
import { Loader } from "@/components/Loader";
import ProgressCircle from "@/components/ProgressCircle";
import { SimilarItems } from "@/components/SimilarItems";
import { SquareButton } from "@/components/SquareButton";
import { KidSeriesPage } from "@/components/series/KidSeriesPage";
import { NextUp } from "@/components/series/NextUp";
import { SeasonPicker } from "@/components/series/SeasonPicker";
import { SeriesButtons } from "@/components/series/SeriesButtons";
import { SeriesHeader } from "@/components/series/SeriesHeader";
import { TVSeriesPage } from "@/components/series/TVSeriesPage";
import { NeonBoard } from "@/constants/Colors";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import { downloadedItemsAtom } from "@/hooks/useDownloadedItem";
import { useSeriesSeasons } from "@/hooks/useSeriesSeasons";
import { useTappedCard } from "@/hooks/useTappedCard";
import {
  downloadsRefreshAtom,
  processesAtom,
  useDownloadActions,
} from "@/providers/DownloadProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { OfflineModeProvider } from "@/providers/OfflineModeProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { useStackHeaderRight } from "@/utils/customHeaderSlot";
import {
  buildOfflineSeriesFromEpisodes,
  getDownloadedEpisodesForSeries,
} from "@/utils/downloads/offline-series";
import { countEpisodes } from "@/utils/episodes";
import { seasonPageHeader } from "@/utils/jellyfin/showCards";
import { storage } from "@/utils/mmkv";
import { useNavTimingStage } from "@/utils/navTiming";
import {
  fetchNextUpForSeries,
  fetchSeriesDetail,
} from "@/utils/prefetchItemRoute";
import { phoneSignal } from "@/utils/query/phoneSignal";
import { titleDetailsState } from "@/utils/tappedCard";
import { seriesBackdropUrl } from "@/utils/titlePageArtwork";

const zeroRevisionAtom = atom(0);

const PROGRESS_RING_SIZE = Math.round(HEADER_ICON_SIZE * 0.79);
const PROGRESS_RING_WIDTH = 2.5;
const BACKDROP_STYLE = { width: "100%", height: "100%" } as const;
const BACKDROP_FALLBACK_STYLE = {
  width: "100%",
  height: "100%",
  backgroundColor: NeonBoard.card,
} as const;
const SIMILAR_STYLE = { marginTop: 16 } as const;
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;

const SeriesMissingDownloadIcon = ({ active }: { active: boolean }) => (
  <HeaderIcon
    name='downloads'
    tintColor={active ? NeonBoard.text : NeonBoard.mid}
  />
);
const SeriesDownloadedIcon = () => (
  <HeaderIcon name='downloaded' tintColor={NeonBoard.green} />
);

type SeriesDownloadStatus = {
  activeCount: number;
  progress: number;
};

const sameSeriesDownloadStatus = (
  a: SeriesDownloadStatus,
  b: SeriesDownloadStatus,
) => a.activeCount === b.activeCount && a.progress === b.progress;

/**
 * Lightweight header download trigger used on online phones BEFORE the user
 * actually taps Download Series, eliminating the eager 756KB+ `AllEpisodes`
 * network request on every show visit while preserving live download progress
 * and already-downloaded state.
 */
const SeriesLazyDownloadButton: React.FC<{
  seriesId: string;
  episodeCount: number;
  loading: boolean;
  onRequestLoad: () => void;
}> = ({ seriesId, episodeCount, loading, onRequestLoad }) => {
  const router = useRouter();

  const processStatusAtom = useMemo(
    () =>
      selectAtom(
        processesAtom,
        (processes): SeriesDownloadStatus => {
          let activeCount = 0;
          let progressSum = 0;
          for (const p of processes) {
            if (
              p?.item?.SeriesId === seriesId &&
              p.status !== "error" &&
              p.status !== "completed"
            ) {
              activeCount += 1;
              progressSum += p.progress || 0;
            }
          }
          return {
            activeCount,
            progress:
              activeCount > 0 ? Math.round(progressSum / activeCount) : 0,
          };
        },
        sameSeriesDownloadStatus,
      ),
    [seriesId],
  );

  const downloadedCountAtom = useMemo(
    () =>
      selectAtom(downloadedItemsAtom, (items) => {
        let count = 0;
        for (const entry of items) {
          if (entry.item.SeriesId === seriesId) count += 1;
        }
        return count;
      }),
    [seriesId],
  );

  const { activeCount, progress } = useAtomValue(processStatusAtom);
  const downloadedCount = useAtomValue(downloadedCountAtom);
  const allDownloaded = episodeCount > 0 && downloadedCount >= episodeCount;

  const handlePress = useCallback(() => {
    if (loading) return;
    if (activeCount > 0) {
      router.push("/downloads");
      return;
    }
    if (allDownloaded) {
      router.push({
        pathname: "/series/[id]",
        params: { id: seriesId, offline: "true" },
      } as Href);
      return;
    }
    onRequestLoad();
  }, [loading, activeCount, allDownloaded, router, seriesId, onRequestLoad]);

  const content = loading ? (
    <Loader />
  ) : activeCount > 1 ? (
    progress === 0 ? (
      <Loader />
    ) : (
      <View className='-rotate-45'>
        <ProgressCircle
          size={PROGRESS_RING_SIZE}
          fill={progress}
          width={PROGRESS_RING_WIDTH}
          tintColor={NeonBoard.green}
          backgroundColor={NeonBoard.line2}
        />
      </View>
    )
  ) : allDownloaded ? (
    <SeriesDownloadedIcon />
  ) : (
    <SeriesMissingDownloadIcon active={activeCount > 0} />
  );

  return (
    <SquareButton size='large' onPress={handlePress}>
      {content}
    </SquareButton>
  );
};

const sortEpisodeSummary = (data: BaseItemDto[] | undefined) =>
  [...(data ?? [])].sort(
    (a, b) =>
      (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0) ||
      (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0),
  );

const Page: React.FC = () => {
  const { id, seasonId, seasonIndex } = useLocalSearchParams<{
    id: string;
    seasonId?: string;
    seasonIndex?: string;
  }>();
  const isKid = useAtomValue(userAtom)?.Policy?.MaxParentalRating != null;
  if (isKid && !Platform.isTV) {
    return (
      <KidSeriesPage
        seriesId={id}
        seasonId={seasonId}
        seasonIndex={seasonIndex}
      />
    );
  }
  return <SeriesPage />;
};

const SeriesPage: React.FC = () => {
  const { t } = useTranslation();
  const params = useLocalSearchParams();
  const {
    id: seriesId,
    seasonId,
    seasonIndex,
    offline: offlineParam,
  } = params as {
    id: string;
    seasonId?: string;
    seasonIndex: string;
    offline?: string;
  };

  const isOffline = offlineParam === "true";

  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { getDownloadedItems } = useDownloadActions();
  const queryClient = useQueryClient();

  // Offline data is built from the downloads, so those queries must refetch
  // when a download is added or deleted. Online data never depends on it:
  // keying online queries on the download count minted a new cache entry and
  // subscribed online pages to every background download tick.
  const offlineRevision = useAtomValue(
    isOffline ? downloadsRefreshAtom : zeroRevisionAtom,
  );

  // For offline mode, construct series data from downloaded episodes
  const {
    data: item,
    status,
    fetchStatus,
    errorUpdateCount,
    refetch,
  } = useQuery({
    queryKey: ["series", seriesId, isOffline, offlineRevision],
    queryFn: async (context) => {
      if (isOffline) {
        return buildOfflineSeriesFromEpisodes(getDownloadedItems(), seriesId);
      }
      if (!api || !user?.Id) return null;
      return fetchSeriesDetail(
        api,
        user.Id,
        seriesId,
        // Leaving the page before the show arrives cancels the request
        phoneSignal(context, Platform.isTV),
        Platform.isTV,
      );
    },
    staleTime: isOffline ? Infinity : Freshness.detail,
    refetchInterval: !isOffline && Platform.isTV ? 60 * 1000 : undefined,
    enabled: isOffline || (!!api && !!user?.Id),
  });

  // Phones, online: opened by a tap on the show's card, the page draws that
  // card's title, artwork and year until `item` arrives. `item` is only ever
  // what the server sent (or, offline, what the downloads hold). `shown` is
  // for drawing; every action and everything below the title reads `item`.
  const card = useTappedCard("series", seriesId, !Platform.isTV && !isOffline);
  const shown = item ?? card;
  const detailsFailed =
    !item &&
    !!card &&
    titleDetailsState({
      details: item,
      status,
      fetchStatus,
      errorUpdateCount,
    }) === "failed";
  // Retry asks again for the show and for whichever of its other requests
  // (seasons, episodes) failed along with it
  const retryDetails = useCallback(() => {
    void refetch();
    void queryClient.refetchQueries({
      predicate: (query) =>
        query.queryKey[0] !== "series" &&
        query.queryKey[1] === seriesId &&
        query.state.status === "error",
    });
  }, [refetch, queryClient, seriesId]);

  // The season list needs only the show's id. Asked for here, it travels
  // with the show in RTT 1; the season picker reads this same request and
  // SeriesHeader derives season & episode counts from it without AllEpisodes.
  const { data: seasons } = useSeriesSeasons(seriesId, isOffline, {
    enabled: !Platform.isTV,
  });

  // Share the exact ["nextUp", seriesId] query with <NextUp> so the episode
  // list's tally mark reads nextUpItem.Id without fetching AllEpisodes.
  const { data: nextUpItems } = useQuery({
    queryKey: ["nextUp", seriesId],
    queryFn: async (context) => {
      if (!api || !user?.Id) return null;
      return fetchNextUpForSeries(
        api,
        user.Id,
        seriesId,
        phoneSignal(context, Platform.isTV),
        Platform.isTV,
      );
    },
    enabled: !isOffline && !Platform.isTV && !!api && !!user?.Id && !!seriesId,
    staleTime: Freshness.default,
  });

  // The season the link names, used once: the picker opens at it, and after
  // that a remount of the picker keeps whatever season the viewer picked. A
  // season without a number names none ("" is not Season 0).
  const [linkedSeasonIndex, setLinkedSeasonIndex] = useState(() =>
    seasonIndex ? Number(seasonIndex) : undefined,
  );
  const onLinkedSeasonUsed = useCallback(
    () => setLinkedSeasonIndex(undefined),
    [],
  );

  // For offline mode, use stored base64 image
  const base64Image = useMemo(() => {
    if (isOffline) {
      return storage.getString(seriesId);
    }
    return null;
  }, [isOffline, seriesId]);

  const backdropUrl = useMemo(() => {
    if (isOffline && base64Image) {
      return `data:image/jpeg;base64,${base64Image}`;
    }
    // The address a card's tap has already started downloading
    if (item) return seriesBackdropUrl(api, item);
    // From the card only when it names the backdrop; without one the top
    // stays empty until the show says which picture goes there
    return card?.BackdropImageTags?.[0] ? seriesBackdropUrl(api, card) : null;
  }, [isOffline, base64Image, api, item, card]);

  const backdropBlurhash = useMemo(() => {
    const tag =
      shown?.BackdropImageTags?.[0] ?? shown?.ParentBackdropImageTags?.[0];
    return tag ? shown?.ImageBlurHashes?.Backdrop?.[tag] : undefined;
  }, [
    shown?.BackdropImageTags,
    shown?.ParentBackdropImageTags,
    shown?.ImageBlurHashes,
  ]);
  const backdropSource = useMemo(
    () => (backdropUrl ? { uri: backdropUrl } : undefined),
    [backdropUrl],
  );
  const backdropPlaceholder = useMemo(
    () => (backdropBlurhash ? { blurhash: backdropBlurhash } : undefined),
    [backdropBlurhash],
  );

  useSetPageAccent(NeonBoard.show);

  // Online phones fetch `AllEpisodes` lazily ONLY when the user taps the
  // Download Series header icon (avoiding a 756KB+ download on every visit).
  // Offline mode reads local downloads and TV keeps its full list for shuffle.
  const [downloadSeriesRequested, setDownloadSeriesRequested] = useState(false);
  const [openDownloadSheetOnLoad, setOpenDownloadSheetOnLoad] = useState(false);

  const {
    data: allEpisodes,
    isLoading,
    isFetching: allEpisodesFetching,
    isError: allEpisodesError,
  } = useQuery({
    queryKey: ["AllEpisodes", seriesId, isOffline, offlineRevision],
    queryFn: async (context) => {
      if (isOffline) {
        return getDownloadedEpisodesForSeries(getDownloadedItems(), seriesId);
      }
      if (!api || !user?.Id) return [];

      const request = {
        seriesId: seriesId,
        userId: user.Id,
        enableUserData: true,
        // Lightweight on purpose: phones only need episode ids/played state
        // for the Download Series action. TV keeps images for shuffle queue.
        enableImages: Platform.isTV ? undefined : false,
      };
      const res = await getTvShowsApi(api).getEpisodes(request, {
        signal: phoneSignal(context, Platform.isTV),
      });
      return res?.data.Items || [];
    },
    select: sortEpisodeSummary,
    // Short on phones: a download must not miss episodes added since
    staleTime: isOffline
      ? Infinity
      : Platform.isTV
        ? Freshness.detail
        : Freshness.progression,
    refetchInterval: !isOffline && Platform.isTV ? 60 * 1000 : undefined,
    enabled:
      (isOffline || (!!api && !!user?.Id)) &&
      (isOffline || Platform.isTV || downloadSeriesRequested),
  });

  // Online phones: the list counts as loaded only once the tap's own read is
  // done. An older copy may still be cached. It then stays loaded, so a later
  // refresh can't close the open sheet.
  const [downloadListReady, setDownloadListReady] = useState(false);
  useEffect(() => {
    if (
      downloadSeriesRequested &&
      !allEpisodesFetching &&
      !allEpisodesError &&
      allEpisodes
    ) {
      setDownloadListReady(true);
    }
  }, [
    downloadSeriesRequested,
    allEpisodesFetching,
    allEpisodesError,
    allEpisodes,
  ]);

  useEffect(() => {
    // A retry over an older copy still reports the last error while it runs
    if (allEpisodesError && !allEpisodesFetching && openDownloadSheetOnLoad) {
      setOpenDownloadSheetOnLoad(false);
      setDownloadSeriesRequested(false);
      toast.error(t("home.downloads.toasts.failed_to_start_download"));
    }
  }, [allEpisodesError, allEpisodesFetching, openDownloadSheetOnLoad, t]);

  const handleRequestDownloadSeries = useCallback(() => {
    setDownloadSeriesRequested(true);
    setOpenDownloadSheetOnLoad(true);
  }, []);

  const handleCloseDownloadSeries = useCallback(() => {
    setOpenDownloadSheetOnLoad(false);
  }, []);

  // Opened from a Season card (only a season's tap names `seasonId`): the
  // page is titled "Mia and Me · Season 4" and shows that season's
  // description, else the show's, for the season on screen. Opened any other
  // way it is the show's page as before.
  // Until the picker reports its season, the linked one from the season list.
  const [seasonOnScreen, setSeasonOnScreen] = useState<BaseItemDto>();
  const seasonHeader = useMemo(() => {
    if (!seasonId || !shown) return undefined;
    const season =
      seasonOnScreen ??
      (seasons as BaseItemDto[] | undefined)?.find((s) => s.Id === seasonId);
    if (!season?.Name) return undefined;
    return seasonPageHeader(shown, season);
  }, [seasonId, shown, seasonOnScreen, seasons]);

  const seasonCount = useMemo(() => {
    if (isOffline || Platform.isTV) {
      return new Set((allEpisodes ?? []).map((e) => e.ParentIndexNumber)).size;
    }
    if (seasons && seasons.length > 0) return seasons.length;
    return item?.ChildCount ?? undefined;
  }, [isOffline, allEpisodes, seasons, item?.ChildCount]);

  const episodeCount = useMemo(() => {
    if (isOffline || Platform.isTV) {
      return countEpisodes(allEpisodes);
    }
    if (downloadListReady && allEpisodes && allEpisodes.length > 0) {
      return countEpisodes(allEpisodes);
    }
    if (item?.RecursiveItemCount != null && item.RecursiveItemCount > 0) {
      return item.RecursiveItemCount;
    }
    if (seasons && seasons.length > 0) {
      const sum = seasons.reduce(
        (acc: number, s: BaseItemDto) => acc + (s.ChildCount ?? 0),
        0,
      );
      return sum > 0 ? sum : undefined;
    }
    return undefined;
  }, [
    isOffline,
    allEpisodes,
    downloadListReady,
    item?.RecursiveItemCount,
    seasons,
  ]);

  // The next unplayed episode carries the tally in the season list.
  const nextUpId = useMemo(() => {
    if (!isOffline && !Platform.isTV) {
      return nextUpItems?.[0]?.Id ?? null;
    }
    return (
      (allEpisodes ?? []).find(
        (e) =>
          !e.UserData?.Played || (e.UserData?.PlaybackPositionTicks ?? 0) > 0,
      )?.Id ?? null
    );
  }, [isOffline, nextUpItems, allEpisodes]);

  const hasLoadedAllEpisodes =
    downloadListReady && !!allEpisodes && allEpisodes.length > 0;
  const canDownloadSeries =
    !Platform.isTV &&
    !isOffline &&
    !!item &&
    (hasLoadedAllEpisodes || (episodeCount ?? 0) > 0);

  useStackHeaderRight(
    canDownloadSeries
      ? () => (
          // ADD TO WATCHLIST is one of the page's buttons now, as on the TV
          <HeaderButtonGroup>
            {hasLoadedAllEpisodes ? (
              <DownloadItems
                size='large'
                title={t("item_card.download.download_series")}
                items={allEpisodes}
                openOnMount={openDownloadSheetOnLoad}
                onClose={handleCloseDownloadSeries}
                MissingDownloadIconComponent={SeriesMissingDownloadIcon}
                DownloadedIconComponent={SeriesDownloadedIcon}
              />
            ) : (
              <SeriesLazyDownloadButton
                seriesId={seriesId}
                episodeCount={episodeCount ?? 0}
                loading={downloadSeriesRequested && allEpisodesFetching}
                onRequestLoad={handleRequestDownloadSeries}
              />
            )}
          </HeaderButtonGroup>
        )
      : undefined,
    [
      canDownloadSeries,
      hasLoadedAllEpisodes,
      allEpisodes,
      openDownloadSheetOnLoad,
      handleCloseDownloadSeries,
      seriesId,
      episodeCount,
      downloadSeriesRequested,
      allEpisodesFetching,
      handleRequestDownloadSeries,
      t,
    ],
  );

  useNavTimingStage(
    "series",
    seriesId,
    "content",
    !!shown && !(item && !isOffline && !backdropUrl),
  );

  const headerImage = useMemo(
    () =>
      backdropSource ? (
        <Image
          source={backdropSource}
          placeholder={backdropPlaceholder}
          decodeFormat={ANDROID_DECODE_FORMAT}
          cachePolicy='memory-disk'
          priority='high'
          contentFit='cover'
          transition={0}
          style={BACKDROP_STYLE}
        />
      ) : (
        <View style={BACKDROP_FALLBACK_STYLE} />
      ),
    [backdropSource, backdropPlaceholder],
  );

  const nextUpItem = nextUpItems?.[0] ?? null;

  const pageHeader = useMemo(
    () =>
      shown ? (
        <View className='flex flex-col'>
          <SeriesHeader
            item={shown}
            seasons={seasonCount}
            episodes={episodeCount}
            title={seasonHeader?.title}
            overview={seasonHeader?.overview}
          />
          {!item &&
            (detailsFailed ? (
              <TitleDetailsFailed
                onRetry={retryDetails}
                retrying={fetchStatus === "fetching"}
              />
            ) : (
              <SeriesButtonsPending />
            ))}
          {!isOffline && item && <SeriesButtons item={item} />}
          {!isOffline && !detailsFailed && (
            <NextUp seriesId={seriesId} item={nextUpItem} />
          )}
        </View>
      ) : null,
    [
      shown,
      seasonCount,
      episodeCount,
      seasonHeader?.title,
      seasonHeader?.overview,
      item,
      detailsFailed,
      retryDetails,
      fetchStatus,
      isOffline,
      seriesId,
      nextUpItem,
    ],
  );

  // Defer below-the-fold SimilarItems by 1 rAF on phones so initial Series
  // mount commits faster (warm tap <20ms) with zero visible pop-in.
  const [showSimilar, setShowSimilar] = useState(() => Platform.isTV);
  useEffect(() => {
    if (Platform.isTV) return;
    const raf = requestAnimationFrame(() => setShowSimilar(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const pageFooter = useMemo(
    () =>
      isOffline || !item || !showSimilar ? null : (
        <SimilarItems
          itemId={seriesId}
          accent={NeonBoard.show}
          style={SIMILAR_STYLE}
        />
      ),
    [isOffline, item, showSimilar, seriesId],
  );

  // For offline mode, we can show the page even without backdropUrl
  // (and a card may open the page before its backdrop is known)
  if (!shown || (item && !isOffline && !backdropUrl)) return null;

  // TV version
  if (Platform.isTV) {
    if (!item) return null;
    return (
      <OfflineModeProvider isOffline={isOffline}>
        <TVSeriesPage
          item={item}
          allEpisodes={allEpisodes}
          isLoading={isLoading}
        />
      </OfflineModeProvider>
    );
  }

  return (
    <OfflineModeProvider isOffline={isOffline}>
      <SeasonPicker
        item={shown}
        seasonActionsReady={!!item}
        initialSeasonId={seasonId}
        initialSeasonIndex={linkedSeasonIndex}
        onInitialSeasonUsed={onLinkedSeasonUsed}
        currentEpisodeId={nextUpId}
        onSeasonChange={seasonId ? setSeasonOnScreen : undefined}
        headerImage={headerImage}
        pageHeader={pageHeader}
        pageFooter={pageFooter}
      />
    </OfflineModeProvider>
  );
};

export default Page;
