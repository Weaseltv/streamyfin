import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getTvShowsApi } from "@jellyfin/sdk/lib/utils/api";
import {
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useAtomValue, useStore } from "jotai";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";
import { Chip } from "@/components/common/Chip";
import { HorizontalScroll } from "@/components/common/HorizontalScroll";
import { LoadingLine } from "@/components/common/LoadingLine";
import { NeonListMenu } from "@/components/common/NeonMenuSheet";
import { SectionHeader } from "@/components/common/SectionHeader";
import { Text } from "@/components/common/Text";
import { TouchableItemRouter } from "@/components/common/TouchableItemRouter";
import { ItemCard, railCardWidth } from "@/components/home/ItemCard";
import { ItemCardText } from "@/components/ItemCardText";
import {
  KidTitleArtwork,
  KidTitleButtons,
  KidTitleHeading,
  KidTitleOverview,
  useKidTitleQuery,
} from "@/components/item/KidTitleContent";
import { TitleDetailsFailed } from "@/components/item/TitleDetailsPending";
import { ParallaxScrollView } from "@/components/ParallaxPage";
import { SimilarItems } from "@/components/SimilarItems";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import { POSTER_CAROUSEL_HEIGHT } from "@/constants/Values";
import useRouter from "@/hooks/useAppRouter";
import { useShuffleQueue } from "@/hooks/useShuffleQueue";
import { useGlobalModalActions } from "@/providers/GlobalModalProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { startupSessionKey } from "@/utils/atoms/startupReady";
import { seasonPageHeader } from "@/utils/jellyfin/showCards";
import {
  isPlayableKidEpisode,
  loadKidEpisodes,
  pickKidNextEpisode,
} from "@/utils/kidTitlePlayback";
import { useNavTimingStage } from "@/utils/navTiming";
import { kidSeasonEpisodesQueryKey } from "@/utils/query/seasonEpisodes";

type KidSeason = BaseItemDto & { Id: string };

const filterKidSeasons = (items: BaseItemDto[]): KidSeason[] =>
  items.filter(
    (item): item is KidSeason => item.Type === "Season" && !!item.Id,
  );

const filterPlayableKidEpisodes = (items: BaseItemDto[]): BaseItemDto[] =>
  items.filter(isPlayableKidEpisode);

export function KidSeriesPage({
  seriesId,
  seasonId,
  seasonIndex,
}: {
  seriesId: string;
  seasonId?: string;
  seasonIndex?: string;
}) {
  const api = useAtomValue(apiAtom);
  const userId = useAtomValue(userAtom)?.Id;
  const queryClient = useQueryClient();
  const scope = startupSessionKey(api?.basePath, userId);
  const router = useRouter();
  useSetPageAccent(NeonBoard.show);

  const showSeason = !!seasonId || (seasonIndex != null && seasonIndex !== "");

  // All RTT-1 kid queries run in parallel through the kid-guarded `api`,
  // strictly keeping `gcTime: 0` and `scope` in every key.
  const series = useKidTitleQuery(seriesId);

  const seasons = useQuery({
    queryKey: ["seasons", seriesId, "kid", scope],
    enabled: !!seriesId && !!scope,
    gcTime: 0,
    staleTime: Freshness.detail,
    queryFn: async ({ signal }) => {
      if (!api || !userId) return [];
      const { data } = await getTvShowsApi(api).getSeasons(
        // Overview: the season's description heads its page
        { seriesId, userId, fields: ["Overview", "ItemCounts"] },
        { signal },
      );
      return data.Items ?? [];
    },
    select: filterKidSeasons,
  });

  const nextUp = useQuery({
    queryKey: ["nextUp", seriesId, "kid", scope],
    enabled: !showSeason && !!seriesId && !!scope,
    gcTime: 0,
    staleTime: Freshness.progression,
    queryFn: async ({ signal }) => {
      if (!api || !userId) return null;
      const shows = getTvShowsApi(api);
      const { data } = await shows.getNextUp({ seriesId, userId }, { signal });
      const next = data.Items?.find(isPlayableKidEpisode);
      if (next) return next;
      const episodes = await loadKidEpisodes(
        async (startIndex, limit) =>
          (
            await shows.getEpisodes(
              {
                seriesId,
                userId,
                startIndex,
                limit,
                enableImages: false,
                isMissing: false,
              },
              { signal },
            )
          ).data,
      );
      return pickKidNextEpisode(episodes) ?? null;
    },
  });

  const season = seasons.data?.find((item) =>
    seasonId ? item.Id === seasonId : item.IndexNumber === Number(seasonIndex),
  );
  // Start season episodes in RTT 1 whenever route `seasonId` is already known,
  // sharing `kidSeasonEpisodesQueryKey` with tap-time
  // prefetch and including `fields: ["Overview"]` to eliminate RTT 4.
  const activeSeasonId = season?.Id ?? seasonId;
  const seasonEpisodes = useQuery({
    queryKey: kidSeasonEpisodesQueryKey(seriesId, activeSeasonId, scope),
    enabled: showSeason && !!activeSeasonId && !!scope,
    gcTime: 0,
    staleTime: Freshness.detail,
    queryFn: async ({ signal }) => {
      if (!api || !userId || !activeSeasonId) return [];
      const { data } = await getTvShowsApi(api).getEpisodes(
        {
          seriesId,
          userId,
          seasonId: activeSeasonId,
          isMissing: false,
          enableUserData: true,
          fields: ["Overview"],
          imageTypeLimit: 1,
          enableImageTypes: ["Primary"],
        },
        { signal },
      );
      return data.Items ?? [];
    },
    select: filterPlayableKidEpisodes,
  });

  // Refresh resume ticks when returning from the player (never on initial mount).
  const didBlurRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (didBlurRef.current && scope) {
        void queryClient.invalidateQueries({
          queryKey: ["episodes", seriesId, "kid-season"],
        });
        void queryClient.invalidateQueries({
          queryKey: ["nextUp", seriesId, "kid", scope],
        });
      }
      return () => {
        didBlurRef.current = true;
      };
    }, [queryClient, seriesId, scope]),
  );

  useNavTimingStage("series", seriesId, "content", !!series.data);
  useNavTimingStage(
    "series",
    seriesId,
    "full",
    Boolean(
      series.data &&
        (showSeason
          ? !!season?.Id && !seasonEpisodes.isPending
          : !seasons.isPending && !nextUp.isPending),
    ),
  );

  if (series.isError) {
    return (
      <KidSeriesStatus
        onRetry={() => void series.refetch()}
        retrying={series.isFetching}
      />
    );
  }
  if (!series.data) return <KidSeriesStatus loading />;

  // As in the main app: "Mia and Me · Season 4" over the season's
  // description, else the show's. It follows the season chip.
  const seasonHeader = season ? seasonPageHeader(series.data, season) : null;
  if (showSeason && !season?.Id) {
    return (
      <KidSeriesStatus
        loading={seasons.isPending && !seasons.isError}
        onRetry={seasons.isError ? () => void seasons.refetch() : undefined}
        retrying={seasons.isFetching}
      />
    );
  }

  return (
    <ParallaxScrollView
      headerHeight={230}
      overlap={40}
      headerImage={<KidTitleArtwork item={series.data} />}
    >
      {season?.Id ? (
        <>
          <KidTitleHeading
            item={series.data}
            seasonCount={seasons.data?.length}
            title={seasonHeader?.title}
          />
          <KidTitleOverview text={seasonHeader?.overview} />
          <KidSeasonPicker
            season={season}
            seasons={seasons.data ?? []}
            onSelect={(id) => router.setParams({ seasonId: id })}
          />
          <KidSeasonDetails
            key={season.Id}
            series={series.data}
            episodes={seasonEpisodes}
          />
        </>
      ) : (
        <>
          <KidTitleHeading
            item={series.data}
            seasonCount={seasons.data?.length}
          />
          <KidSeriesButtons
            item={series.data}
            seriesId={seriesId}
            nextUp={nextUp}
          />
          <KidTitleOverview text={series.data.Overview} />
          <KidSeasons items={seasons.data ?? []} loading={seasons.isLoading} />
          <SimilarItems itemId={seriesId} accent={NeonBoard.show} hideIfEmpty />
        </>
      )}
    </ParallaxScrollView>
  );
}

function KidSeriesButtons({
  item,
  seriesId,
  nextUp,
}: {
  item: BaseItemDto;
  seriesId: string;
  nextUp: UseQueryResult<BaseItemDto | null, Error>;
}) {
  const api = useAtomValue(apiAtom);
  const userId = useAtomValue(userAtom)?.Id;
  const store = useStore();
  const { t } = useTranslation();
  const { startShuffle } = useShuffleQueue();

  const shuffle = useMutation({
    mutationFn: async () => {
      if (!api || !userId) return [];
      const shows = getTvShowsApi(api);
      const { data } = await shows.getEpisodes({
        seriesId,
        userId,
        sortBy: "Random",
        limit: 100,
        isMissing: false,
      });
      const episodes = (data.Items ?? []).filter(isPlayableKidEpisode);
      // A kid may have just one playable episode in a large series.
      return episodes.length ? episodes : nextUp.data ? [nextUp.data] : [];
    },
  });

  const onShuffle = () => {
    shuffle.mutate(undefined, {
      onSuccess: (episodes) => {
        if (store.get(apiAtom) === api && store.get(userAtom)?.Id === userId) {
          startShuffle(seriesId, episodes);
        }
      },
    });
  };

  return (
    <>
      <KidTitleButtons
        item={item}
        playable={nextUp.data ?? undefined}
        onShuffle={onShuffle}
        shuffleDisabled={shuffle.isPending || !nextUp.data}
      />
      <LoadingLine accent={NeonBoard.show} active={nextUp.isFetching} />
      {nextUp.isError && (
        <TitleDetailsFailed
          onRetry={() => void nextUp.refetch()}
          retrying={nextUp.isFetching}
        />
      )}
      {shuffle.isError && (
        <Text variant='meta' muted style={{ paddingHorizontal: Sizes.gutter }}>
          {t("item_card.could_not_load_item")}
        </Text>
      )}
    </>
  );
}

function KidSeasons({
  items,
  loading,
}: {
  items: BaseItemDto[];
  loading: boolean;
}) {
  const { t } = useTranslation();
  if (!loading && !items.length) return null;
  return (
    <>
      <SectionHeader title={t("item_card.seasons")} accent={NeonBoard.show} />
      <HorizontalScroll
        data={items}
        loading={loading}
        height={POSTER_CAROUSEL_HEIGHT}
        keyExtractor={(item) => item.Id!}
        renderItem={(item) => (
          <TouchableItemRouter
            item={item}
            style={{ width: railCardWidth("vertical") }}
          >
            <ItemCard item={item} orientation='vertical' />
            <ItemCardText item={item} />
          </TouchableItemRouter>
        )}
      />
    </>
  );
}

function KidSeasonPicker({
  season,
  seasons,
  onSelect,
}: {
  season: KidSeason;
  seasons: KidSeason[];
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { showModal, hideModal } = useGlobalModalActions();
  const name = (item: BaseItemDto) => item.Name || t("item_card.season");
  return (
    <View
      style={{
        paddingHorizontal: Sizes.gutter,
        paddingVertical: 12,
        alignItems: "flex-start",
      }}
    >
      <Chip
        label={name(season)}
        caret
        accent={NeonBoard.show}
        onPress={() =>
          showModal(
            <NeonListMenu
              title={t("item_card.seasons")}
              accent={NeonBoard.show}
              options={seasons.map((item) => ({
                value: item.Id,
                title: name(item),
              }))}
              selection={season.Id}
              onSelect={onSelect}
              onClose={hideModal}
            />,
            { menu: true },
          )
        }
      />
    </View>
  );
}

function KidSeasonDetails({
  series,
  episodes,
}: {
  series: BaseItemDto;
  episodes: UseQueryResult<BaseItemDto[], Error>;
}) {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState<string>();
  const selected =
    episodes.data?.find((item) => item.Id === selectedId) ?? episodes.data?.[0];

  return (
    <>
      <HorizontalScroll
        data={episodes.data}
        loading={episodes.isLoading}
        noItemsText={t(
          episodes.isError
            ? "item_card.could_not_load_item"
            : "item_card.no_episodes_for_this_season",
        )}
        keyExtractor={(item) => item.Id!}
        extraData={selected?.Id}
        renderItem={(item) => (
          <Pressable
            accessibilityRole='button'
            accessibilityState={{ selected: item.Id === selected?.Id }}
            accessibilityLabel={item.Name ?? undefined}
            onPress={() => setSelectedId(item.Id ?? undefined)}
            style={{
              width: railCardWidth("horizontal"),
              opacity: item.Id === selected?.Id ? 1 : 0.6,
            }}
          >
            <ItemCard
              item={item}
              orientation='horizontal'
              useEpisodePoster
              badge={null}
            />
            <ItemCardText item={item} />
          </Pressable>
        )}
      />
      {selected && (
        <>
          <KidTitleHeading
            item={selected}
            fallbackRating={series.OfficialRating}
          />
          <KidTitleButtons item={selected} playable={selected} />
          <KidTitleOverview text={selected.Overview} />
        </>
      )}
    </>
  );
}

function KidSeriesStatus({
  loading,
  onRetry,
  retrying,
}: {
  loading?: boolean;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View
      style={{
        flex: 1,
        justifyContent: "center",
        backgroundColor: NeonBoard.stage,
      }}
    >
      {loading ? (
        <LoadingLine accent={NeonBoard.show} active />
      ) : onRetry ? (
        <TitleDetailsFailed onRetry={onRetry} retrying={retrying} />
      ) : (
        <Text variant='body' muted style={{ paddingHorizontal: Sizes.gutter }}>
          {t("item_card.could_not_load_item")}
        </Text>
      )}
    </View>
  );
}
