import { useInfiniteQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useAtomValue } from "jotai";
import uniqBy from "lodash/uniqBy";
import { useCallback, useMemo } from "react";
import { Platform } from "react-native";
import { Text } from "@/components/common/Text";
import { textShadowStyle } from "@/components/jellyseerr/discover/GenericSlideCard";
import ParallaxSlideShow from "@/components/jellyseerr/ParallaxSlideShow";
import JellyseerrPoster from "@/components/posters/JellyseerrPoster";
import { Freshness } from "@/constants/queryFreshness";
import {
  Endpoints,
  isJellyseerrMovieOrTvResult,
  jellyseerrApiAtom,
  SEERR_IMAGE_SIZES,
} from "@/hooks/useJellyseerr";
import { useTitleProgress } from "@/hooks/useTitleProgress";
import { DiscoverSliderType } from "@/utils/jellyseerr/server/constants/discover";
import type {
  MovieResult,
  TvResult,
} from "@/utils/jellyseerr/server/models/Search";
import { phoneSignal } from "@/utils/query/phoneSignal";

const MAX_BACKDROPS = 10;

export default function JellyseerrGenrePage() {
  const local = useLocalSearchParams();
  const jellyseerrApi = useAtomValue(jellyseerrApiAtom);

  const { genreId, name, type } = local as unknown as {
    genreId: string;
    name: string;
    type: DiscoverSliderType;
  };

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
    useInfiniteQuery({
      queryKey: ["jellyseerr", "genre", type, genreId],
      queryFn: async (ctx) => {
        const params: any = {
          page: Number(ctx.pageParam),
          genre: genreId,
        };

        return jellyseerrApi?.discover(
          Number(type) === DiscoverSliderType.MOVIE_GENRES
            ? Endpoints.DISCOVER_MOVIES
            : Endpoints.DISCOVER_TV,
          params,
          phoneSignal(ctx, Platform.isTV),
        );
      },
      enabled: !!jellyseerrApi && !!genreId,
      initialPageParam: 1,
      getNextPageParam: (lastPage) =>
        lastPage && lastPage.page < lastPage.totalPages
          ? lastPage.page + 1
          : undefined,
      staleTime: Freshness.catalog,
      refetchOnWindowFocus: false,
    });

  const flatData = useMemo(
    () =>
      uniqBy(
        data?.pages
          ?.filter((p) => p?.results.length)
          .flatMap(
            (p) =>
              p?.results.filter((r) => isJellyseerrMovieOrTvResult(r)) ?? [],
          ),
        "id",
      ) ?? [],
    [data],
  );

  const progressFor = useTitleProgress(flatData);
  const backdrops = useMemo(
    () =>
      jellyseerrApi
        ? flatData
            .filter((r) => !!r.backdropPath)
            .slice(0, MAX_BACKDROPS)
            .map((r) =>
              jellyseerrApi.imageProxy(
                r.backdropPath,
                SEERR_IMAGE_SIZES.backdrop.filter,
                SEERR_IMAGE_SIZES.backdrop.width,
              ),
            )
        : [],
    [jellyseerrApi, flatData],
  );

  const keyExtractor = useCallback(
    (item: MovieResult | TvResult) => item.id.toString(),
    [],
  );
  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const renderPoster = useCallback(
    (item: MovieResult | TvResult, _index: number) => (
      <JellyseerrPoster progress={progressFor(item)} item={item} />
    ),
    [progressFor],
  );
  const logoElement = useMemo(
    () => (
      <Text
        variant='display'
        style={[
          { textAlign: "center", bottom: 4 },
          textShadowStyle.shadow,
          { shadowRadius: 10 },
        ]}
      >
        {name}
      </Text>
    ),
    [name],
  );

  return (
    <ParallaxSlideShow
      backdropIdentity={`genreId:${jellyseerrApi?.axios.defaults.baseURL}:${genreId}`}
      data={flatData}
      images={backdrops}
      listHeader=''
      keyExtractor={keyExtractor}
      onEndReached={handleEndReached}
      isLoading={isLoading}
      logo={logoElement}
      renderItem={renderPoster}
    />
  );
}
