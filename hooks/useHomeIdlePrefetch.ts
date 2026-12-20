import type {
  BaseItemDto,
  ItemFields,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import {
  type InfiniteData,
  onlineManager,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigation } from "expo-router";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useRef } from "react";
import { Dimensions, InteractionManager, Platform } from "react-native";
import { prefetchServerImage } from "@/components/common/ServerImage";
import { Freshness } from "@/constants/queryFreshness";
import { DETAIL_ITEM_FIELDS, itemDetailQueryKey } from "@/hooks/useItemQuery";
import { sessionsQueryOptions } from "@/hooks/useSessions";
import {
  prefetchTitleIndexIfStale,
  titleIndexOwner,
  warmTitleIndexInMemory,
} from "@/hooks/useTitleSearch";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  confirmedPolicyUserAtom,
  requestsTabVisibleAtom,
} from "@/utils/atoms/requestStatus";
import { effectiveSettingsAtom } from "@/utils/atoms/settings";
import {
  startupReadySessionAtom,
  startupSessionKey,
} from "@/utils/atoms/startupReady";
import { scheduleIdlePhoneRouteModuleWarm } from "@/utils/idleModuleWarm";
import {
  cachedJustWatchLists,
  cachedServiceCodes,
  JUSTWATCH_STREAMING_PREFS,
} from "@/utils/justWatchLists";
import { storage } from "@/utils/mmkv";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { watchlistGridQueryOptions } from "@/utils/query/favorites";
import { libraryCountQueryOptions } from "@/utils/query/libraryCount";
import {
  prefetchLibraryLanding,
  prioritizeLibrariesForWarm,
} from "@/utils/query/libraryQueries";
import { streamingCollectionPage0QueryOptions } from "@/utils/streamingCollections";
import { titlePageArtworkUris } from "@/utils/titlePageArtwork";

const TIER_1_DELAY_MS = 300;
const TIER_2_DELAY_MS = 650;
const TAB_PRELOAD_DELAY_MS = 850;
const MODULE_WARM_DELAY_MS = 950;
const TIER_3_DELAY_MS = 1600;
const ANDROID_TAB_PRELOAD_STAGGER_MS = 200;
const ANDROID_MODULE_WARM_STAGGER_MS = 50;

const ADULT_CONTINUE_BATCH_SIZE = 4;
const KID_CONTINUE_BATCH_SIZE = 2;
const TOP_ARTWORK_COUNT = 2;
const TOP_STREAMING_SERVICES_COUNT = 3;
const STREAMING_SERVICES_CONCURRENCY = 2;
const LIBRARY_COUNT_CONCURRENCY = 2;
const IDLE_ARTWORK_CACHE_POLICY =
  Platform.OS === "android" ? ("disk" as const) : ("memory-disk" as const);

const _KID_TITLE_FIELDS: ItemFields[] = ["Overview"];

export interface UseHomeIdlePrefetchOptions {
  /** True when Home is focused, reachable, and rendering sections. */
  enabled: boolean;
  /** True once above-the-fold Home Wave-1 rows have settled. */
  aboveFoldSettled: boolean;
  /** Restrict strictly to kid-safe subset (top 2 Continue Watching, gcTime: 0). */
  isKid?: boolean;
  /** Visible libraries (after hiddenLibraries filtering) for adult library-count warming. */
  userViews?: readonly BaseItemDto[];
  /** Direct Continue Watching items when available (used by KidHome). */
  continueItems?: readonly BaseItemDto[];
}

function isPlayableTitle(item: BaseItemDto): boolean {
  return Boolean(item.Id) && (item.Type === "Movie" || item.Type === "Episode");
}

function collectTopUniquePlayable(
  items: readonly BaseItemDto[],
  limit: number,
): BaseItemDto[] {
  const seen = new Set<string>();
  const out: BaseItemDto[] = [];
  for (const item of items) {
    if (!isPlayableTitle(item) || !item.Id || seen.has(item.Id)) continue;
    seen.add(item.Id);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Staggered, `AbortController`-cancelled idle warmer mounted on phone Home
 * (`HomeMobile` and kid-safe subset on `KidHome`).
 *
 * Strictly gated behind `startupReadySessionAtom` + `aboveFoldSettled` +
 * `InteractionManager.runAfterInteractions`, and cancelled immediately on
 * blur, unmount, offline transition, or profile switch so active navigation
 * always owns 100% of HTTP/2 bandwidth.
 */
export function useHomeIdlePrefetch({
  enabled,
  aboveFoldSettled,
  isKid = false,
  userViews,
  continueItems,
}: UseHomeIdlePrefetchOptions): void {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const startupReadySession = useAtomValue(startupReadySessionAtom);
  const confirmedPolicyUser = useAtomValue(confirmedPolicyUserAtom);
  const queryClient = useQueryClient();
  const store = useStore();
  const navigation = useNavigation();

  const userViewsRef = useRef(userViews);
  userViewsRef.current = userViews;
  const continueItemsRef = useRef(continueItems);
  continueItemsRef.current = continueItems;

  const userId = user?.Id;
  const basePath = api?.basePath;
  const sessionKey = startupSessionKey(basePath, userId);
  const startupReady = !!sessionKey && startupReadySession === sessionKey;

  // Strictly gate phone idle prefetch behind server-confirmed policy so:
  // 1) Optimistic boot's 1-RTT `preparePhoneProfile` (`getCurrentUser` +
  //    `readPreferences`) owns exclusive HTTP/2 + JS-thread bandwidth, and
  // 2) Adult prefetch/tab preloads/module warms are strictly fail-closed until
  //    the server confirms this session's parental-rating policy.
  // Depend on primitives so distinct `UserDto` object references written by
  // `JellyfinProvider` and `RequestPolicyRunner` never abort/restart warmers.
  const policyConfirmed = Platform.isTV || confirmedPolicyUser !== null;
  const policyIsKid = confirmedPolicyUser?.Policy?.MaxParentalRating != null;

  useEffect(() => {
    if (Platform.isTV) return;
    if (!enabled || !aboveFoldSettled || !startupReady || !policyConfirmed)
      return;
    if (!api || !user || !userId || !basePath || !sessionKey) return;
    if (!onlineManager.isOnline()) return;

    const controller = new AbortController();
    const { signal } = controller;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const interactionHandles: ReturnType<
      typeof InteractionManager.runAfterInteractions
    >[] = [];
    let cancelModuleWarm: (() => void) | null = null;
    let warmedStreamingServices = false;
    const kidMode =
      isKid ||
      isPhoneKid(user) ||
      user.Policy?.MaxParentalRating != null ||
      policyIsKid;

    const isStillValid = (): boolean =>
      !signal.aborted &&
      onlineManager.isOnline() &&
      store.get(apiAtom) === api &&
      store.get(userAtom)?.Id === userId;

    const scheduleTimer = (delayMs: number, fn: () => void) => {
      const id = setTimeout(() => {
        if (!isStillValid()) return;
        fn();
      }, delayMs);
      timers.push(id);
    };

    const runKidTier1 = async () => {
      if (!isStillValid()) return;
      const ceiling = user.Policy?.MaxParentalRating;
      if (ceiling == null) return;

      const sourceItems =
        continueItemsRef.current ??
        queryClient.getQueryData<BaseItemDto[]>([
          "kidHome",
          "continue",
          basePath,
          userId,
          ceiling,
        ]) ??
        [];
      const top = collectTopUniquePlayable(
        sourceItems,
        KID_CONTINUE_BATCH_SIZE,
      );
      if (top.length === 0) return;

      for (const item of top.slice(0, TOP_ARTWORK_COUNT)) {
        for (const uri of titlePageArtworkUris(api, item)) {
          void prefetchServerImage(
            uri,
            basePath,
            IDLE_ARTWORK_CACHE_POLICY,
          ).catch(() => undefined);
        }
      }
      // Kid titles use `gcTime: 0` (evicted immediately when unmounted), so
      // idle warming covers artwork only while tap-time `prefetchItemRoute`
      // fetches details during the push transition.
    };

    const runAdultTier1 = async () => {
      if (!isStillValid()) return;
      const merged = queryClient.getQueryData<InfiniteData<BaseItemDto[]>>([
        "home",
        "continueAndNextUp",
      ]);
      const rawItems: BaseItemDto[] = merged
        ? merged.pages.flat()
        : [
            ...(queryClient
              .getQueryData<InfiniteData<BaseItemDto[]>>([
                "home",
                "resumeItems",
              ])
              ?.pages.flat() ?? []),
            ...(queryClient
              .getQueryData<InfiniteData<BaseItemDto[]>>(["home", "nextUp-all"])
              ?.pages.flat() ?? []),
          ];

      const top = collectTopUniquePlayable(rawItems, ADULT_CONTINUE_BATCH_SIZE);
      if (top.length === 0) return;

      for (const item of top.slice(0, TOP_ARTWORK_COUNT)) {
        for (const uri of titlePageArtworkUris(api, item)) {
          void prefetchServerImage(
            uri,
            basePath,
            IDLE_ARTWORK_CACHE_POLICY,
          ).catch(() => undefined);
        }
      }

      const missingIds = top
        .map((item) => item.Id!)
        .filter((id) => {
          const state = queryClient.getQueryState(
            itemDetailQueryKey(id, DETAIL_ITEM_FIELDS),
          );
          return (
            state?.status !== "success" ||
            Date.now() - state.dataUpdatedAt >= Freshness.detail
          );
        });
      if (missingIds.length === 0 || !isStillValid()) return;

      try {
        const response = await getItemsApi(api).getItems(
          {
            userId,
            ids: missingIds,
            fields: DETAIL_ITEM_FIELDS,
            enableTotalRecordCount: false,
            imageTypeLimit: 1,
            enableImageTypes: ["Primary", "Backdrop"],
          },
          { signal },
        );
        if (!isStillValid()) return;
        for (const item of response.data.Items ?? []) {
          if (!item.Id) continue;
          queryClient.setQueryData(
            itemDetailQueryKey(item.Id, DETAIL_ITEM_FIELDS),
            item,
          );
        }
      } catch {
        // Best-effort idle warming.
      }
    };

    const warmTopStreamingServices = async () => {
      if (!isStillValid()) return;
      const streamingServices =
        queryClient.getQueryData<BaseItemDto[]>([
          "home",
          "streaming",
          basePath,
          userId,
        ]) ?? [];
      const queue = streamingServices
        .slice(0, TOP_STREAMING_SERVICES_COUNT)
        .filter((service): service is BaseItemDto & { Id: string } =>
          Boolean(service.Id),
        );
      if (queue.length === 0) return;
      warmedStreamingServices = true;
      let cursor = 0;
      const worker = async () => {
        while (cursor < queue.length && isStillValid()) {
          const service = queue[cursor++];
          try {
            await queryClient.prefetchInfiniteQuery(
              streamingCollectionPage0QueryOptions(api, userId, service.Id),
            );
          } catch {
            // Ignore individual service warm errors.
          }
        }
      };
      const count = Math.min(STREAMING_SERVICES_CONCURRENCY, queue.length);
      await Promise.all(Array.from({ length: count }, worker));
    };

    const runAdultTier2 = async () => {
      if (!isStillValid()) return;
      const settings = store.get(effectiveSettingsAtom);

      // 1) Pre-warm JustWatch streaming rankings & server service codes (shared by every service page).
      void cachedJustWatchLists(api, userId, JUSTWATCH_STREAMING_PREFS).catch(
        () => undefined,
      );
      void queryClient
        .prefetchQuery({
          queryKey: ["streaming-service-codes", basePath, userId],
          queryFn: () => cachedServiceCodes(api, userId),
          staleTime: Freshness.catalog,
        })
        .catch(() => undefined);

      // 2) Pre-warm Watchlist page 0.
      void queryClient
        .prefetchInfiniteQuery(
          watchlistGridQueryOptions({
            api,
            userId,
            server: user.ServerId || basePath,
          }),
        )
        .catch(() => undefined);

      // 3) Off-render MMKV parse of the Search title index (no network yet).
      if (settings.searchEngine === "Jellyfin") {
        const owner = titleIndexOwner(api, user);
        if (owner) {
          const cached = warmTitleIndexInMemory(owner);
          const queryKey = ["search-title-index", owner] as const;
          if (cached && !queryClient.getQueryData(queryKey)) {
            queryClient.setQueryData(queryKey, cached, {
              updatedAt: cached.at,
            });
          }
        }
      }

      // 4) Pre-warm active Sessions (adult-only).
      void queryClient
        .prefetchQuery(sessionsQueryOptions(api, user))
        .catch(() => undefined);

      // 5) Promoted Top 3 Streaming Services page 0 (concurrency 2, user's row
      // order) so Netflix & Prime Video are warm within ~1.2s of Home paint.
      await warmTopStreamingServices();
      if (!isStillValid()) return;

      // 6) Visible library counts (concurrency 2, only when showStats !== false).
      const views = userViewsRef.current;
      if (settings.libraryOptions?.showStats !== false && views?.length) {
        const queue = views.filter((library) => Boolean(library.Id));
        let cursor = 0;
        const worker = async () => {
          while (cursor < queue.length && isStillValid()) {
            const library = queue[cursor++];
            try {
              await queryClient.prefetchQuery(
                libraryCountQueryOptions(api, userId, library),
              );
            } catch {
              // Ignore per-library failure.
            }
          }
        };
        const count = Math.min(LIBRARY_COUNT_CONCURRENCY, queue.length);
        await Promise.all(Array.from({ length: count }, worker));
      }
    };

    const runAdultTabPreloads = () => {
      if (!isStillValid()) return;
      // Preload persistent adult tabs (`(requests)` ONLY when visible for this
      // adult), scheduled independently so slow background network work never
      // delays tab mounting. On Android, stagger by 200ms inside
      // runAfterInteractions to avoid a post-load JS freeze.
      const parent = navigation.getParent?.() as
        | { preload?: (name: string) => void }
        | undefined;
      if (typeof parent?.preload !== "function") return;
      const tabsToPreload = ["(search)", "(libraries)", "(favorites)"];
      if (store.get(requestsTabVisibleAtom)) {
        tabsToPreload.push("(requests)");
      }
      if (Platform.OS === "android") {
        tabsToPreload.forEach((tab, index) => {
          scheduleTimer(index * ANDROID_TAB_PRELOAD_STAGGER_MS, () => {
            const handle = InteractionManager.runAfterInteractions(() => {
              if (!isStillValid()) return;
              try {
                parent.preload?.(tab);
              } catch {
                // Navigator may not support preload in current state.
              }
            });
            interactionHandles.push(handle);
          });
        });
      } else {
        try {
          for (const tab of tabsToPreload) {
            parent.preload(tab);
          }
        } catch {
          // Navigator may not support preload in current state.
        }
      }
    };

    const runAdultTier3 = async () => {
      if (!isStillValid()) return;
      const settings = store.get(effectiveSettingsAtom);

      // Catch Top 3 Streaming Services if the Home row hadn't settled yet at Tier 2.
      if (!warmedStreamingServices) {
        await warmTopStreamingServices();
        if (!isStillValid()) return;
      }

      // 1) Refresh Search title index in background ONLY if missing or >6h stale.
      if (settings.searchEngine === "Jellyfin") {
        await prefetchTitleIndexIfStale(queryClient, api, user, signal).catch(
          () => undefined,
        );
      }

      if (!isStillValid()) return;

      // 2) Serialized warm of top 4 everyday library landings (concurrency 1).
      const viewsToWarm = prioritizeLibrariesForWarm(
        userViewsRef.current ?? [],
      );
      const screenWidth = Dimensions.get("window").width;
      for (const library of viewsToWarm) {
        if (!isStillValid()) return;
        try {
          await prefetchLibraryLanding(
            queryClient,
            api,
            userId,
            library,
            screenWidth,
            {
              sequential: true,
              storage,
              shouldContinue: isStillValid,
            },
          );
        } catch {
          // Ignore individual library warm errors.
        }
      }
    };

    const runKidTabPreload = () => {
      if (!isStillValid()) return;
      const parent = navigation.getParent?.() as
        | { preload?: (name: string) => void }
        | undefined;
      if (typeof parent?.preload !== "function") return;
      const preloadSearch = () => {
        if (!isStillValid()) return;
        try {
          // Only `(search)` is kid-visible; never preload adult tabs.
          parent.preload?.("(search)");
        } catch {
          // Navigator may not support preload in current state.
        }
      };
      if (Platform.OS === "android") {
        const handle = InteractionManager.runAfterInteractions(preloadSearch);
        interactionHandles.push(handle);
      } else {
        preloadSearch();
      }
    };

    const interactionHandle = InteractionManager.runAfterInteractions(() => {
      if (!isStillValid()) return;
      if (kidMode) {
        scheduleTimer(TIER_1_DELAY_MS, () => {
          void runKidTier1();
        });
        scheduleTimer(TAB_PRELOAD_DELAY_MS, () => {
          runKidTabPreload();
        });
        if (Platform.OS === "android") {
          scheduleTimer(MODULE_WARM_DELAY_MS, () => {
            cancelModuleWarm?.();
            cancelModuleWarm = scheduleIdlePhoneRouteModuleWarm(isStillValid, {
              kidMode: true,
              staggerMs: ANDROID_MODULE_WARM_STAGGER_MS,
            });
          });
        }
        return;
      }

      scheduleTimer(TIER_1_DELAY_MS, () => {
        void runAdultTier1();
      });
      scheduleTimer(TIER_2_DELAY_MS, () => {
        void runAdultTier2();
      });
      scheduleTimer(TAB_PRELOAD_DELAY_MS, () => {
        runAdultTabPreloads();
      });
      if (Platform.OS === "android") {
        scheduleTimer(MODULE_WARM_DELAY_MS, () => {
          cancelModuleWarm?.();
          cancelModuleWarm = scheduleIdlePhoneRouteModuleWarm(isStillValid, {
            kidMode: false,
            staggerMs: ANDROID_MODULE_WARM_STAGGER_MS,
          });
        });
      }
      scheduleTimer(TIER_3_DELAY_MS, () => {
        void runAdultTier3();
      });
    });

    return () => {
      controller.abort();
      cancelModuleWarm?.();
      cancelModuleWarm = null;
      interactionHandle.cancel();
      for (const handle of interactionHandles) {
        handle.cancel();
      }
      for (const id of timers) {
        clearTimeout(id);
      }
    };
  }, [
    enabled,
    aboveFoldSettled,
    startupReady,
    policyConfirmed,
    policyIsKid,
    api,
    user,
    userId,
    basePath,
    sessionKey,
    isKid,
    queryClient,
    store,
    navigation,
  ]);
}
