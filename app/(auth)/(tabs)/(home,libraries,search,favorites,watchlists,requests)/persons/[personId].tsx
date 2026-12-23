import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
} from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  type InfiniteData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useAtomValue } from "jotai";
import type React from "react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "@/components/Button";
import { ItemImage } from "@/components/common/ItemImage";
import { Image } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import { TouchableItemRouter } from "@/components/common/TouchableItemRouter";
import { RailSkeleton } from "@/components/home/RailSkeleton";
import { ItemCardText } from "@/components/ItemCardText";
import { Loader } from "@/components/Loader";
import { MoviesTitleHeader } from "@/components/movies/MoviesTitleHeader";
import { OverviewText } from "@/components/OverviewText";
import { ParallaxScrollView } from "@/components/ParallaxPage";
import MoviePoster from "@/components/posters/MoviePoster";
import { Freshness } from "@/constants/queryFreshness";
import {
  scrollListToStart,
  useHomeRowPosition,
} from "@/hooks/useHomeRowPosition";
import { useTappedCard } from "@/hooks/useTappedCard";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import {
  BACKDROP_QUALITY,
  ImageWidths,
  imageWidthFor,
} from "@/utils/imageSizes";
import { getBackdropUrl } from "@/utils/jellyfin/image/getBackdropUrl";
import { getPrimaryImageUrl } from "@/utils/jellyfin/image/getPrimaryImageUrl";
import { useNavTimingStage } from "@/utils/navTiming";
import {
  fetchPersonDetail,
  fetchPersonFilmographyPage,
} from "@/utils/prefetchItemRoute";
import { phoneSignal } from "@/utils/query/phoneSignal";

const TVActorPage = Platform.isTV
  ? (require("@/components/persons/TVActorPage")
      .TVActorPage as React.ComponentType<{ personId: string }>)
  : null;

const FULL_STYLE = { width: "100%" as const, height: "100%" as const };
const RAIL_ITEM_STYLE = { marginRight: 10 };
const RAIL_CONTENT_STYLE = { paddingHorizontal: 16 };
const ERROR_PADDING_STYLE = { padding: 24, gap: 12 };
const FILMOGRAPHY_ERROR_STYLE = { padding: 16, gap: 8 };
const FILMOGRAPHY_DRAW_DISTANCE = Platform.OS === "android" ? 120 : 250;
const FILMOGRAPHY_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;

const keyExtractor = (item: BaseItemDto, index: number) =>
  item.Id ?? String(index);

const page: React.FC = () => {
  const local = useLocalSearchParams();
  const { personId } = local as { personId: string };

  // Render TV-optimized page on TV platforms
  if (Platform.isTV && TVActorPage) {
    return <TVActorPage personId={personId} />;
  }

  return <MobileActorPage personId={personId} />;
};

const MobileActorPage: React.FC<{ personId: string }> = ({ personId }) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useOfflineMode();
  const { width: screenWidth } = useWindowDimensions();

  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);

  const preview = useTappedCard(
    "person",
    personId,
    !Platform.isTV && !isOffline,
  );

  // Query 1: person metadata/bio (runs in parallel with filmography below)
  const {
    data: item,
    isPending: l1,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["item", personId, api?.basePath, user?.Id],
    queryFn: async (context) => {
      if (!api || !user?.Id) return null;
      return fetchPersonDetail(
        api,
        user.Id,
        personId,
        phoneSignal(context, Platform.isTV),
      );
    },
    enabled: !!personId && !!api && !!user?.Id,
    staleTime: Freshness.person,
  });

  // Seed filmography placeholder from any cached `MoreMoviesWithActor` query
  // for the same person and user so titles appear immediately while page 1 loads.
  const filmographyPlaceholder = useMemo<
    InfiniteData<BaseItemDtoQueryResult | null, number> | undefined
  >(() => {
    if (!personId || !user?.Id) return undefined;
    const cachedEntries = queryClient.getQueriesData<unknown>({
      queryKey: ["actor", "movies", personId],
    });
    const seeded: BaseItemDto[] = [];
    const seen = new Set<string>();
    for (const [key, value] of cachedEntries) {
      if (!Array.isArray(value) || key[4] !== user.Id) continue;
      for (const entry of value) {
        const dto = entry as BaseItemDto | null | undefined;
        if (!dto?.Id || seen.has(dto.Id)) continue;
        seen.add(dto.Id);
        seeded.push(dto);
      }
    }
    if (seeded.length === 0) return undefined;
    return {
      pages: [{ Items: seeded, TotalRecordCount: seeded.length }],
      pageParams: [0],
    };
  }, [personId, queryClient, user?.Id]);

  const filmographyQueryKey = useMemo(
    () => ["actor", "movies", personId, api?.basePath ?? "", user?.Id ?? ""],
    [personId, api?.basePath, user?.Id],
  );

  // Query 2: filmography (runs unconditionally at mount in parallel with Query 1)
  const {
    data: filmographyData,
    fetchNextPage,
    hasNextPage,
    isError: filmographyError,
    isFetching: filmographyFetching,
    isPlaceholderData: filmographyIsPlaceholder,
    refetch: refetchFilmography,
  } = useInfiniteQuery({
    queryKey: filmographyQueryKey,
    queryFn: async (context) => {
      if (!api || !user?.Id) return null;
      return fetchPersonFilmographyPage(
        api,
        user.Id,
        personId,
        context.pageParam,
        phoneSignal(context, Platform.isTV),
      );
    },
    staleTime: Freshness.default,
    placeholderData: filmographyPlaceholder,
    getNextPageParam: (lastPage, pages) => {
      if (
        !lastPage?.Items?.length ||
        !lastPage?.TotalRecordCount ||
        lastPage.TotalRecordCount === 0
      )
        return undefined;

      const accumulatedItems = pages.reduce(
        (acc, curr) => acc + (curr?.Items?.length || 0),
        0,
      );
      if (accumulatedItems < lastPage.TotalRecordCount) {
        return accumulatedItems;
      }
      return undefined;
    },
    initialPageParam: 0,
    enabled: !!personId && !!api && !!user?.Id,
  });

  const shown = item ?? preview;

  const filmographySettled =
    (filmographyData !== undefined && !filmographyIsPlaceholder) ||
    filmographyError;

  useNavTimingStage("person", personId, "content", Boolean(shown?.Id));
  useNavTimingStage(
    "person",
    personId,
    "full",
    Boolean(item?.Id && filmographySettled),
  );

  const heroWidth = imageWidthFor(screenWidth);
  const hasBackdropTag = Boolean(shown?.BackdropImageTags?.[0]);
  const hasPrimaryTag = Boolean(shown?.ImageTags?.Primary);

  const [failedBackdrop, setFailedBackdrop] = useState<string>();
  const [loadedHeroUrl, setLoadedHeroUrl] = useState<string>();

  const heroUrl = useMemo(() => {
    if (!api || !shown?.Id) return null;
    if (hasBackdropTag) {
      return getBackdropUrl({
        api,
        item: shown,
        quality: BACKDROP_QUALITY,
        width: heroWidth,
      });
    }
    if (hasPrimaryTag) {
      return getPrimaryImageUrl({
        api,
        item: shown,
        quality: BACKDROP_QUALITY,
        width: heroWidth,
      });
    }
    return null;
  }, [api, shown, hasBackdropTag, hasPrimaryTag, heroWidth]);

  // Cached PersonAvatar thumbnail shown immediately underneath while the full-width
  // portrait resolves, giving 0ms RAM paint on first tap.
  const avatarPreviewUrl = useMemo(() => {
    if (!api || !shown?.Id || hasBackdropTag || !hasPrimaryTag) return null;
    return getPrimaryImageUrl({
      api,
      item: shown,
      width: ImageWidths.avatar,
    });
  }, [api, shown, hasBackdropTag, hasPrimaryTag]);

  const handleHeroLoad = useCallback(() => {
    if (heroUrl) setLoadedHeroUrl(heroUrl);
  }, [heroUrl]);

  const handleHeroError = useCallback(() => {
    if (heroUrl) setFailedBackdrop(heroUrl);
  }, [heroUrl]);

  const flatFilmography = useMemo(
    () =>
      (filmographyData?.pages
        .flatMap((p) => p?.Items)
        .filter(Boolean) as BaseItemDto[]) || [],
    [filmographyData],
  );

  const rowKey = useMemo(
    () => JSON.stringify(filmographyQueryKey),
    [filmographyQueryKey],
  );
  const itemKeys = useMemo(
    () => flatFilmography.map((entry) => entry.Id ?? ""),
    [flatFilmography],
  );
  const rowPosition = useHomeRowPosition<FlashListRef<BaseItemDto>>(
    rowKey,
    itemKeys,
    scrollListToStart,
    filmographyData?.pages.length ?? 0,
  );

  const handleFilmographyEndReached = useCallback(() => {
    if (hasNextPage && !filmographyFetching && !filmographyIsPlaceholder) {
      void fetchNextPage();
    }
  }, [
    hasNextPage,
    filmographyFetching,
    filmographyIsPlaceholder,
    fetchNextPage,
  ]);

  const renderFilmographyItem = useCallback(
    ({ item: credit }: { item: BaseItemDto }) => (
      <View style={RAIL_ITEM_STYLE}>
        <TouchableItemRouter item={credit} className='flex flex-col w-28'>
          <View>
            <MoviePoster item={credit} />
            <ItemCardText item={credit} />
          </View>
        </TouchableItemRouter>
      </View>
    ),
    [],
  );

  const heroSource = useMemo(
    () => (heroUrl ? { uri: heroUrl } : undefined),
    [heroUrl],
  );
  const avatarPreviewSource = useMemo(
    () => (avatarPreviewUrl ? { uri: avatarPreviewUrl } : undefined),
    [avatarPreviewUrl],
  );

  const headerImage = useMemo(() => {
    if (!shown?.Id) {
      return <View style={FULL_STYLE} />;
    }
    if (heroSource && heroUrl && failedBackdrop !== heroUrl) {
      return (
        <View style={FULL_STYLE}>
          {avatarPreviewSource && loadedHeroUrl !== heroUrl ? (
            <Image
              source={avatarPreviewSource}
              transition={0}
              contentFit='cover'
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          <Image
            source={heroSource}
            priority='high'
            transition={0}
            contentFit='cover'
            onLoad={handleHeroLoad}
            onError={handleHeroError}
            style={FULL_STYLE}
          />
        </View>
      );
    }
    return (
      <ItemImage
        item={shown}
        variant='Primary'
        width={heroWidth}
        quality={BACKDROP_QUALITY}
        priority='high'
      />
    );
  }, [
    shown,
    heroSource,
    heroUrl,
    failedBackdrop,
    avatarPreviewSource,
    loadedHeroUrl,
    handleHeroLoad,
    handleHeroError,
    heroWidth,
  ]);

  if (!shown?.Id && l1) {
    return (
      <View className='justify-center items-center h-full'>
        <Loader />
      </View>
    );
  }

  if (!shown?.Id) {
    return (
      <View style={ERROR_PADDING_STYLE}>
        <Text variant='body' muted>
          {t("home.section_failed")}
        </Text>
        <Button variant='border' loading={isFetching} onPress={() => refetch()}>
          {t("home.retry")}
        </Button>
      </View>
    );
  }

  return (
    <ParallaxScrollView headerImage={headerImage}>
      <View className='flex flex-col space-y-4 my-4'>
        {isError && (
          <Button
            variant='border'
            loading={isFetching}
            onPress={() => refetch()}
          >
            {t("home.retry")}
          </Button>
        )}
        <View className='px-4 mb-4'>
          <MoviesTitleHeader item={shown} className='mb-4' />
          <OverviewText text={shown.Overview} />
        </View>

        <Text className='px-4 text-2xl font-bold mb-2 text-neutral-100'>
          {t("item_card.appeared_in")}
        </Text>
        {filmographyData === undefined && filmographyError ? (
          <View style={FILMOGRAPHY_ERROR_STYLE}>
            <Text variant='meta' muted>
              {t("home.section_failed")}
            </Text>
            <Button
              variant='border'
              loading={filmographyFetching}
              onPress={() => refetchFilmography()}
            >
              {t("home.retry")}
            </Button>
          </View>
        ) : filmographyData === undefined ? (
          <RailSkeleton orientation='vertical' />
        ) : (
          <View>
            {filmographyError && (
              <Button
                variant='border'
                loading={filmographyFetching}
                onPress={() => refetchFilmography()}
              >
                {t("home.retry")}
              </Button>
            )}
            <FlashList
              ref={rowPosition.ref}
              onLoad={rowPosition.onReady}
              onContentSizeChange={rowPosition.flush}
              maintainVisibleContentPosition={
                rowPosition.home ? { disabled: true } : undefined
              }
              data={flatFilmography}
              keyExtractor={keyExtractor}
              renderItem={renderFilmographyItem}
              horizontal
              onEndReached={handleFilmographyEndReached}
              onEndReachedThreshold={0.5}
              drawDistance={FILMOGRAPHY_DRAW_DISTANCE}
              overrideProps={FILMOGRAPHY_OVERRIDE_PROPS}
              contentContainerStyle={RAIL_CONTENT_STYLE}
              showsHorizontalScrollIndicator={false}
              ListEmptyComponent={
                <View className='flex-1 justify-center items-center'>
                  <Text variant='meta' muted className='text-center'>
                    {t("item_card.no_data_available")}
                  </Text>
                </View>
              }
            />
          </View>
        )}
      </View>
    </ParallaxScrollView>
  );
};

export default page;
