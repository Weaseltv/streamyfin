import { onlineManager } from "@tanstack/react-query";
import type React from "react";
import { memo, type PropsWithChildren, useCallback } from "react";
import {
  Platform,
  TouchableOpacity,
  type TouchableOpacityProps,
} from "react-native";
import useRouter from "@/hooks/useAppRouter";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import type { MediaType } from "@/utils/jellyseerr/server/constants/media";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type { PersonCreditCast } from "@/utils/jellyseerr/server/models/Person";
import type {
  MovieResult,
  TvResult,
} from "@/utils/jellyseerr/server/models/Search";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import { markNavStart } from "@/utils/navTiming";
import { holdTappedSeerrCard } from "@/utils/tappedSeerrCard";

interface Props extends TouchableOpacityProps {
  result?: MovieResult | TvResult | MovieDetails | TvDetails | PersonCreditCast;
  mediaTitle: string;
  releaseYear?: number;
  canRequest: boolean;
  posterSrc: string;
  mediaType: MediaType;
}

const VALID_ORIGINS = new Set([
  "(home)",
  "(search)",
  "(libraries)",
  "(requests)",
  "(favorites)",
  "(watchlists)",
]);

export const TouchableJellyseerrRouter: React.FC<PropsWithChildren<Props>> =
  memo(function TouchableJellyseerrRouter({
    result,
    mediaTitle,
    releaseYear,
    canRequest,
    posterSrc,
    mediaType,
    children,
    ...props
  }) {
    const router = useRouter();
    const from = useItemNavigationOrigin();

    const handlePress = useCallback(() => {
      if (!result) return;
      if (result.id !== undefined) {
        markNavStart("jellyseerr", `${mediaType}:${result.id}`);
      }

      if (Platform.isTV) {
        router.push({
          pathname: `/(auth)/(tabs)/${from}/jellyseerr/page` as never,
          params: {
            ...result,
            mediaTitle,
            ...(releaseYear === undefined ? {} : { releaseYear }),
            canRequest: canRequest.toString(),
            posterSrc,
            mediaType,
          } as never,
        });
        return;
      }

      const card =
        onlineManager.isOnline() && result.id !== undefined
          ? holdTappedSeerrCard({
              id: Number(result.id),
              mediaType,
              title: mediaTitle,
              releaseYear,
              posterPath: result.posterPath ?? undefined,
              backdropPath: result.backdropPath ?? undefined,
              overview: result.overview ?? undefined,
              voteAverage: result.voteAverage,
              voteCount: result.voteCount,
              genreIds:
                "genreIds" in result && Array.isArray(result.genreIds)
                  ? result.genreIds
                  : undefined,
              mediaInfo: result.mediaInfo,
              posterSrc: posterSrc || undefined,
            })
          : undefined;

      router.push({
        pathname: `/(auth)/(tabs)/${from}/jellyseerr/page` as never,
        params: {
          id: String(result.id),
          mediaType,
          ...(card ? { card } : {}),
          mediaTitle,
          // Left out when unknown, so the title page shows no year at all.
          ...(releaseYear === undefined
            ? {}
            : { releaseYear: String(releaseYear) }),
          canRequest: canRequest.toString(),
          posterSrc,
        } as never,
      });
    }, [
      result,
      mediaType,
      router,
      from,
      mediaTitle,
      releaseYear,
      canRequest,
      posterSrc,
    ]);

    if (!VALID_ORIGINS.has(from)) return null;

    return (
      <TouchableOpacity onPress={handlePress} {...props}>
        {children}
      </TouchableOpacity>
    );
  });
