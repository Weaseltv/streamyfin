import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useNavigation } from "expo-router";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useRef } from "react";
import { Dimensions, Platform } from "react-native";
import { prefetchServerImage } from "@/components/common/ServerImage";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { seasonIndexAtom } from "@/utils/atoms/seasonIndex";
import { BACKDROP_QUALITY, imageWidthFor } from "@/utils/imageSizes";
import { getBackdropUrl } from "@/utils/jellyfin/image/getBackdropUrl";
import { getPrimaryImageUrl } from "@/utils/jellyfin/image/getPrimaryImageUrl";
import {
  prefetchBatchItemDetails,
  prefetchItemRoute,
} from "@/utils/prefetchItemRoute";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { titlePageArtworkUris } from "@/utils/titlePageArtwork";

const PREFETCH_DELAY_MS = 30;
const TOP_MOVIES_BUDGET = 2;
const TOP_EPISODES_BUDGET = 1;

export interface UseSearchResultPrefetchOptions {
  searchQueryMatches: boolean;
  loading: boolean;
  movies?: readonly BaseItemDto[];
  series?: readonly BaseItemDto[];
  episodes?: readonly BaseItemDto[];
  collections?: readonly BaseItemDto[];
  actors?: readonly BaseItemDto[];
}

function actorHeroUri(api: Api, actor: BaseItemDto): string | null {
  const width = imageWidthFor(Dimensions.get("window").width);
  if (actor.BackdropImageTags?.[0]) {
    return getBackdropUrl({
      api,
      item: actor,
      quality: BACKDROP_QUALITY,
      width,
    });
  }
  if (actor.ImageTags?.Primary) {
    return getPrimaryImageUrl({
      api,
      item: actor,
      quality: BACKDROP_QUALITY,
      width,
    });
  }
  return null;
}

/**
 * Bounded post-settle pre-warmer for phone adult search results.
 *
 * Waits 30ms after `!loading` (leaving `search-query` `full` timing untouched),
 * warms top 2 Movies + top 1 Episode (single batched `/Items` call), top 1
 * Series, and top 1 Actor, and only then warms top artwork into RAM cache.
 *
 * Never cancels already-in-flight TanStack prefetches on blur/cleanup so a tap
 * immediately adopts the in-flight query with zero duplicate HTTP request.
 */
export function useSearchResultPrefetch({
  searchQueryMatches,
  loading,
  movies,
  series,
  episodes,
  collections,
  actors,
}: UseSearchResultPrefetchOptions): void {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const isOffline = useOfflineMode();
  const queryClient = useQueryClient();
  const store = useStore();
  const navigation = useNavigation();

  const kid = isPhoneKid(user);
  const topMovies = movies?.slice(0, TOP_MOVIES_BUDGET);
  const topEpisodes = episodes?.slice(0, TOP_EPISODES_BUDGET);
  const topMovie0 = topMovies?.[0];
  const topMovie1 = topMovies?.[1];
  const topEpisode0 = topEpisodes?.[0];
  const topSeries0 = series?.[0];
  const topCollection0 = collections?.[0];
  const topActor0 = actors?.[0];

  const targetsRef = useRef({
    topMovie0,
    topMovie1,
    topEpisode0,
    topSeries0,
    topCollection0,
    topActor0,
  });
  targetsRef.current = {
    topMovie0,
    topMovie1,
    topEpisode0,
    topSeries0,
    topCollection0,
    topActor0,
  };

  const canPrefetch =
    !Platform.isTV &&
    !isOffline &&
    !kid &&
    user?.Policy?.MaxParentalRating == null &&
    Boolean(api) &&
    Boolean(user?.Id) &&
    searchQueryMatches &&
    !loading;

  const topMovie0Id = topMovie0?.Id;
  const topMovie1Id = topMovie1?.Id;
  const topEpisode0Id = topEpisode0?.Id;
  const topSeries0Id = topSeries0?.Id;
  const topCollection0Id = topCollection0?.Id;
  const topActor0Id = topActor0?.Id;

  useEffect(() => {
    if (!canPrefetch || !api || !user?.Id) return;
    if (!onlineManager.isOnline() || !navigation.isFocused()) return;

    const detailIds = [topMovie0Id, topMovie1Id, topEpisode0Id].filter(
      (id): id is string => Boolean(id),
    );
    if (
      detailIds.length === 0 &&
      !topSeries0Id &&
      !topCollection0Id &&
      !topActor0Id
    )
      return;

    let cancelled = false;

    const timer = setTimeout(() => {
      if (cancelled || !onlineManager.isOnline() || !navigation.isFocused()) {
        return;
      }

      const {
        topMovie0: movie0,
        topSeries0: series0,
        topCollection0: collection0,
        topActor0: actor0,
      } = targetsRef.current;

      const jsonTasks: Promise<void>[] = [];

      if (detailIds.length > 0) {
        jsonTasks.push(
          prefetchBatchItemDetails(queryClient, api, user.Id, detailIds),
        );
      }

      if (series0?.Id) {
        let rememberedSeasonIndex: number | undefined;
        const raw = store.get(seasonIndexAtom)?.[series0.Id];
        if (raw !== null && raw !== undefined && raw !== "") {
          const parsed = Number(raw);
          if (!Number.isNaN(parsed)) rememberedSeasonIndex = parsed;
        }
        jsonTasks.push(
          prefetchItemRoute(queryClient, api, user, series0, {
            isOffline: false,
            isTV: false,
            rememberedSeasonIndex,
          }),
        );
      }

      if (collection0?.Id) {
        jsonTasks.push(
          prefetchItemRoute(queryClient, api, user, collection0, {
            isOffline: false,
            isTV: false,
          }),
        );
      }

      if (actor0?.Id) {
        jsonTasks.push(
          prefetchItemRoute(queryClient, api, user, actor0, {
            isOffline: false,
            isTV: false,
          }),
        );
      }

      void Promise.allSettled(jsonTasks).then(() => {
        if (cancelled || !onlineManager.isOnline() || !navigation.isFocused()) {
          return;
        }
        const uris: string[] = [];
        if (movie0) uris.push(...titlePageArtworkUris(api, movie0));
        if (series0) uris.push(...titlePageArtworkUris(api, series0));
        if (actor0) {
          const hero = actorHeroUri(api, actor0);
          if (hero) uris.push(hero);
        }
        for (const uri of uris) {
          void prefetchServerImage(uri, api.basePath).catch(() => undefined);
        }
      });
    }, PREFETCH_DELAY_MS);

    const unsubscribeBlur = navigation.addListener("blur", () => {
      cancelled = true;
      clearTimeout(timer);
    });

    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribeBlur();
    };
  }, [
    canPrefetch,
    api,
    user,
    queryClient,
    store,
    navigation,
    topMovie0Id,
    topMovie1Id,
    topEpisode0Id,
    topSeries0Id,
    topCollection0Id,
    topActor0Id,
  ]);
}
