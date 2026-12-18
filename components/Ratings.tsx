import { Ionicons } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useAtomValue } from "jotai";
import { useMemo } from "react";
import { Platform, View, type ViewProps } from "react-native";
import {
  getJellyseerrMediaType,
  type JellyseerrMediaItem,
  jellyseerrApiAtom,
} from "@/hooks/useJellyseerr";
import { MediaType } from "@/utils/jellyseerr/server/constants/media";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type {
  MovieResult,
  TvResult,
} from "@/utils/jellyseerr/server/models/Search";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import { phoneSignal } from "@/utils/query/phoneSignal";
import { AwardsBadge } from "./AwardsBadge";
import { Badge } from "./Badge";

interface Props extends ViewProps {
  item?: BaseItemDto | null;
}

export const Ratings: React.FC<Props> = ({ item, ...props }) => {
  if (!item) return null;
  return (
    <View
      className='flex flex-row flex-wrap items-center mt-2 gap-2'
      {...props}
    >
      {item.OfficialRating && (
        <Badge text={item.OfficialRating} variant='gray' />
      )}
      {item.CommunityRating && (
        <Badge
          text={item.CommunityRating.toFixed(1)}
          variant='gray'
          iconLeft={<Ionicons name='star' size={14} color='gold' />}
        />
      )}
      {item.CriticRating && (
        <Badge
          text={item.CriticRating}
          variant='gray'
          iconLeft={
            <Image
              source={
                item.CriticRating < 60
                  ? require("@/assets/images/rt_rotten.svg")
                  : require("@/assets/images/rt_fresh.svg")
              }
              style={{
                width: 14,
                height: 14,
              }}
            />
          }
        />
      )}
      <AwardsBadge item={item} />
    </View>
  );
};

const RATINGS_STALE_MS = 30 * 60 * 1000;

export const JellyserrRatings: React.FC<{
  result:
    | MovieResult
    | TvResult
    | TvDetails
    | MovieDetails
    | {
        id?: number | string;
        mediaType?: MediaType;
        voteAverage?: number;
        voteCount?: number;
      };
  mediaType?: MediaType;
}> = ({ result, mediaType: explicitMediaType }) => {
  const jellyseerrApi = useAtomValue(jellyseerrApiAtom);

  const mediaType = useMemo(
    () =>
      explicitMediaType ??
      getJellyseerrMediaType(result as JellyseerrMediaItem),
    [explicitMediaType, result],
  );
  const numericId = useMemo(() => {
    const n = Number(result?.id);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }, [result?.id]);

  const { data, isLoading } = useQuery({
    queryKey: ["jellyseerr", numericId, mediaType, "ratings"],
    queryFn: async (ctx) => {
      const signal = phoneSignal(ctx, Platform.isTV);
      return mediaType === MediaType.MOVIE
        ? jellyseerrApi?.movieRatings(numericId!, signal)
        : jellyseerrApi?.tvRatings(numericId!, signal);
    },
    staleTime: RATINGS_STALE_MS,
    retry: false,
    enabled: !!jellyseerrApi && numericId !== undefined && !!mediaType,
  });

  // Expo Router serializes the vote count, so even an unrated title can arrive with a truthy "0".
  const voteAverage = Number(result?.voteAverage);
  const hasVotes =
    Number(result?.voteCount) > 0 &&
    Number.isFinite(voteAverage) &&
    voteAverage > 0;

  return (
    (isLoading ||
      hasVotes ||
      (data?.criticsRating && !!data?.criticsScore) ||
      (data?.audienceRating && !!data?.audienceScore)) && (
      <View className='flex flex-row flex-wrap space-x-1'>
        {data?.criticsRating && !!data?.criticsScore && (
          <Badge
            text={`${data.criticsScore}%`}
            variant='gray'
            iconLeft={
              <Image
                className='mr-1'
                source={
                  data?.criticsRating === "Rotten"
                    ? require("@/assets/images/rt_rotten.svg")
                    : require("@/assets/images/rt_fresh.svg")
                }
                style={{
                  width: 14,
                  height: 14,
                }}
              />
            }
          />
        )}
        {data?.audienceRating && !!data?.audienceScore && (
          <Badge
            text={`${data.audienceScore}%`}
            variant='gray'
            iconLeft={
              <Image
                className='mr-1'
                source={
                  data?.audienceRating === "Spilled"
                    ? require("@/assets/images/rt_aud_rotten.svg")
                    : require("@/assets/images/rt_aud_fresh.svg")
                }
                style={{
                  width: 14,
                  height: 14,
                }}
              />
            }
          />
        )}
        {hasVotes && (
          <Badge
            text={`${Math.round(voteAverage * 10)}%`}
            variant='gray'
            iconLeft={
              <Image
                className='mr-1'
                source={require("@/assets/images/tmdb_logo.svg")}
                style={{
                  width: 14,
                  height: 14,
                }}
              />
            }
          />
        )}
      </View>
    )
  );
};
