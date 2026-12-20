import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useStore } from "jotai";
import type React from "react";
import { memo, type PropsWithChildren, useCallback } from "react";
import {
  type GestureResponderEvent,
  Platform,
  TouchableOpacity,
  type TouchableOpacityProps,
} from "react-native";
import { Image } from "@/components/common/ServerImage";
import useRouter from "@/hooks/useAppRouter";
import { hasAnyCustomHeadersAtom } from "@/hooks/useHeadersForUrl";
import { jellyseerrApiAtom, SEERR_IMAGE_SIZES } from "@/hooks/useJellyseerr";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import {
  getHeadersForUrl,
  optionsWithOptionalHeaders,
} from "@/utils/customHeaders";
import type { MediaType } from "@/utils/jellyseerr/server/constants/media";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type { PersonCreditCast } from "@/utils/jellyseerr/server/models/Person";
import type {
  MovieResult,
  TvResult,
} from "@/utils/jellyseerr/server/models/Search";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import { markNavStart } from "@/utils/navTiming";
import { prefetchJellyseerrDetail } from "@/utils/query/jellyseerrDetail";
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
    onPressIn,
    delayPressIn = 80,
    ...props
  }) {
    const router = useRouter();
    const from = useItemNavigationOrigin();
    const queryClient = useQueryClient();
    // Read lazily in handlers so cards never subscribe or re-render on session updates.
    const store = useStore();

    const handlePressIn = useCallback(
      (event: GestureResponderEvent) => {
        onPressIn?.(event);
        if (Platform.isTV || !result || result.id === undefined) return;
        const numericId = Number(result.id);
        if (!Number.isFinite(numericId) || numericId <= 0) return;
        void prefetchJellyseerrDetail(
          queryClient,
          store.get(jellyseerrApiAtom),
          mediaType,
          numericId,
          { isTV: Platform.isTV },
        );
      },
      [mediaType, onPressIn, queryClient, result, store],
    );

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

      const numericId =
        result.id !== undefined ? Number(result.id) : Number.NaN;
      const api = store.get(jellyseerrApiAtom);
      if (api && Number.isFinite(numericId) && numericId > 0) {
        void prefetchJellyseerrDetail(queryClient, api, mediaType, numericId, {
          includeRatings: true,
          isTV: Platform.isTV,
        });
      }

      const card =
        onlineManager.isOnline() && result.id !== undefined
          ? holdTappedSeerrCard({
              id: numericId,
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
          // Omit posterSrc (always contains %3A%2F%2F) and mediaTitle when the
          // in-memory tappedCard holds them, so useAppRouter's resolveLocalStackPush
          // takes the synchronous StackActions.push fast path.
          ...(card ? { card } : { mediaTitle, posterSrc }),
          // Left out when unknown, so the title page shows no year at all.
          ...(releaseYear === undefined
            ? {}
            : { releaseYear: String(releaseYear) }),
          canRequest: canRequest.toString(),
        } as never,
      });

      if (
        result.backdropPath &&
        api &&
        !Platform.isTV &&
        onlineManager.isOnline()
      ) {
        const backdropUri = api.imageProxy(
          result.backdropPath,
          SEERR_IMAGE_SIZES.backdrop.filter,
          SEERR_IMAGE_SIZES.backdrop.width,
        );
        const headers = store.get(hasAnyCustomHeadersAtom)
          ? getHeadersForUrl(backdropUri, {
              jellyseerrBaseUrl: api.axios.defaults.baseURL,
            })
          : undefined;
        void Image.prefetch(
          backdropUri,
          optionsWithOptionalHeaders(
            { cachePolicy: "memory-disk" as const },
            headers,
          ),
        ).catch(() => undefined);
      }
    }, [
      result,
      mediaType,
      router,
      from,
      mediaTitle,
      releaseYear,
      canRequest,
      posterSrc,
      queryClient,
      store,
    ]);

    if (!VALID_ORIGINS.has(from)) return null;

    return (
      <TouchableOpacity
        delayPressIn={delayPressIn}
        onPressIn={handlePressIn}
        onPress={handlePress}
        {...props}
      >
        {children}
      </TouchableOpacity>
    );
  });
