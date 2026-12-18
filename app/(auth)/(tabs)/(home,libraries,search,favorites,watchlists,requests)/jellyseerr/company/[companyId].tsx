import { useInfiniteQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useAtomValue } from "jotai";
import uniqBy from "lodash/uniqBy";
import { useCallback, useMemo } from "react";
import { Platform } from "react-native";
import { Image } from "@/components/common/ServerImage";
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
import { COMPANY_LOGO_IMAGE_FILTER } from "@/utils/jellyseerr/src/components/Discover/NetworkSlider";
import { phoneSignal } from "@/utils/query/phoneSignal";

const MAX_BACKDROPS = 10;

export default function JellyseerrCompanyPage() {
  const local = useLocalSearchParams();
  const jellyseerrApi = useAtomValue(jellyseerrApiAtom);

  const { companyId, image, type } = local as unknown as {
    companyId: string;
    name: string;
    image: string;
    type: DiscoverSliderType; //This gets converted to a string because it's a url param
  };

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
    useInfiniteQuery({
      queryKey: ["jellyseerr", "company", type, companyId],
      queryFn: async (ctx) => {
        const params: any = {
          page: Number(ctx.pageParam),
        };
        return jellyseerrApi?.discover(
          `${
            Number(type) === DiscoverSliderType.NETWORKS
              ? Endpoints.DISCOVER_TV_NETWORK
              : Endpoints.DISCOVER_MOVIES_STUDIO
          }/${companyId}`,
          params,
          phoneSignal(ctx, Platform.isTV),
        );
      },
      enabled: !!jellyseerrApi && !!companyId,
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
            .filter((r) => !!(r as TvResult | MovieResult).backdropPath)
            .slice(0, MAX_BACKDROPS)
            .map((r) =>
              jellyseerrApi.imageProxy(
                (r as TvResult | MovieResult).backdropPath,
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
      <Image
        id={companyId}
        recyclingKey={companyId}
        transition={0}
        className='bottom-1 w-1/2'
        source={{
          uri: jellyseerrApi?.imageProxy(image, COMPANY_LOGO_IMAGE_FILTER),
        }}
        cachePolicy={"memory-disk"}
        contentFit='contain'
        style={{
          aspectRatio: "4/3",
        }}
      />
    ),
    [companyId, jellyseerrApi, image],
  );

  return (
    <ParallaxSlideShow
      backdropIdentity={`companyId:${jellyseerrApi?.axios.defaults.baseURL}:${companyId}`}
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
