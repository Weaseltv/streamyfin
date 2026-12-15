import { useInfiniteQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import uniqBy from "lodash/uniqBy";
import { useMemo } from "react";
import { Text } from "@/components/common/Text";
import { textShadowStyle } from "@/components/jellyseerr/discover/GenericSlideCard";
import ParallaxSlideShow from "@/components/jellyseerr/ParallaxSlideShow";
import JellyseerrPoster from "@/components/posters/JellyseerrPoster";
import { Endpoints, useJellyseerr } from "@/hooks/useJellyseerr";
import { useTitleProgress } from "@/hooks/useTitleProgress";
import { DiscoverSliderType } from "@/utils/jellyseerr/server/constants/discover";

export default function JellyseerrGenrePage() {
  const local = useLocalSearchParams();
  const { jellyseerrApi, isJellyseerrMovieOrTvResult } = useJellyseerr();

  const { genreId, name, type } = local as unknown as {
    genreId: string;
    name: string;
    type: DiscoverSliderType;
  };

  const { data, fetchNextPage, hasNextPage } = useInfiniteQuery({
    queryKey: ["jellyseerr", "company", type, genreId],
    queryFn: async ({ pageParam }) => {
      const params: any = {
        page: Number(pageParam),
        genre: genreId,
      };

      return jellyseerrApi?.discover(
        type === DiscoverSliderType.MOVIE_GENRES
          ? Endpoints.DISCOVER_MOVIES
          : Endpoints.DISCOVER_TV,
        params,
      );
    },
    enabled: !!jellyseerrApi && !!genreId,
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) =>
      (lastPage?.page || pages?.findLast((p) => p?.results.length)?.page || 1) +
      1,
    staleTime: 0,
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
            .map((r) =>
              jellyseerrApi.imageProxy(
                r.backdropPath,
                "w1920_and_h800_multi_faces",
              ),
            )
        : [],
    [jellyseerrApi, flatData],
  );

  return (
    <ParallaxSlideShow
      backdropIdentity={`genreId:${jellyseerrApi?.axios.defaults.baseURL}:${genreId}`}
      data={flatData}
      images={backdrops}
      listHeader=''
      keyExtractor={(item) => item.id.toString()}
      onEndReached={() => {
        if (hasNextPage) {
          fetchNextPage();
        }
      }}
      logo={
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
      }
      renderItem={(item, _index) => (
        <JellyseerrPoster progress={progressFor(item)} item={item} />
      )}
    />
  );
}
