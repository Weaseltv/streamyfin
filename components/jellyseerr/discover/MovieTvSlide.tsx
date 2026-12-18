import { useInfiniteQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import uniqBy from "lodash/uniqBy";
import type React from "react";
import { useCallback, useMemo } from "react";
import { Platform, type ViewProps } from "react-native";
import Slide, { type SlideProps } from "@/components/jellyseerr/discover/Slide";
import JellyseerrPoster from "@/components/posters/JellyseerrPoster";
import { Freshness } from "@/constants/queryFreshness";
import {
  type DiscoverEndpoint,
  Endpoints,
  isJellyseerrMovieOrTvResult,
  jellyseerrApiAtom,
} from "@/hooks/useJellyseerr";
import { useTitleProgress } from "@/hooks/useTitleProgress";
import { DiscoverSliderType } from "@/utils/jellyseerr/server/constants/discover";
import { phoneSignal } from "@/utils/query/phoneSignal";

const MovieTvSlide: React.FC<SlideProps & ViewProps> = ({
  slide,
  ...props
}) => {
  const jellyseerrApi = useAtomValue(jellyseerrApiAtom);

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: ["jellyseerr", "discover", slide.id],
      queryFn: async (ctx) => {
        let endpoint: DiscoverEndpoint | undefined;
        let params: any = {
          page: Number(ctx.pageParam),
        };

        switch (slide.type) {
          case DiscoverSliderType.TRENDING:
            endpoint = Endpoints.DISCOVER_TRENDING;
            break;
          case DiscoverSliderType.POPULAR_MOVIES:
          case DiscoverSliderType.UPCOMING_MOVIES:
            endpoint = Endpoints.DISCOVER_MOVIES;
            if (slide.type === DiscoverSliderType.UPCOMING_MOVIES)
              params = {
                ...params,
                primaryReleaseDateGte: new Date().toISOString().split("T")[0],
              };
            break;
          case DiscoverSliderType.POPULAR_TV:
          case DiscoverSliderType.UPCOMING_TV:
            endpoint = Endpoints.DISCOVER_TV;
            if (slide.type === DiscoverSliderType.UPCOMING_TV)
              params = {
                ...params,
                firstAirDateGte: new Date().toISOString().split("T")[0],
              };
            break;
        }

        return endpoint
          ? jellyseerrApi?.discover(
              endpoint,
              params,
              phoneSignal(ctx, Platform.isTV),
            )
          : null;
      },
      initialPageParam: 1,
      getNextPageParam: (lastPage) =>
        lastPage && lastPage.page < lastPage.totalPages
          ? lastPage.page + 1
          : undefined,
      enabled: !!jellyseerrApi,
      staleTime: Freshness.catalog,
      refetchOnWindowFocus: false,
    });

  const flatData = useMemo(
    () =>
      uniqBy(
        data?.pages
          ?.filter((p) => p?.results.length)
          .flatMap((p) =>
            p?.results.filter((r) => isJellyseerrMovieOrTvResult(r)),
          ),
        "id",
      ),
    [data],
  );

  const progressFor = useTitleProgress(flatData);
  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const renderPoster = useCallback(
    (item: any) => (
      <JellyseerrPoster progress={progressFor(item)} item={item} />
    ),
    [progressFor],
  );
  return (
    flatData &&
    flatData?.length > 0 && (
      <Slide
        {...props}
        slide={slide}
        data={flatData}
        keyExtractor={(item) => item!.id.toString()}
        onEndReached={handleEndReached}
        renderItem={renderPoster}
      />
    )
  );
};

export default MovieTvSlide;
