import type {
  BaseItemDto,
  PublicSystemInfo,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi, getSystemApi } from "@jellyfin/sdk/lib/utils/api";
import {
  type QueryClient,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useMemo } from "react";
import { Platform } from "react-native";
import { Freshness } from "@/constants/queryFreshness";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useSetting } from "@/utils/atoms/settings";
import { phoneSignal } from "@/utils/query/phoneSignal";
import { createStreamystatsApi } from "@/utils/streamystats/api";
import type {
  GetWatchlistItemsParams,
  StreamystatsWatchlist,
} from "@/utils/streamystats/types";

export const watchlistDetailQueryKey = (
  watchlistId: number | undefined,
  params: GetWatchlistItemsParams | undefined,
  streamyStatsServerUrl: string | undefined,
) =>
  [
    "streamystats",
    "watchlist",
    watchlistId,
    params?.type,
    params?.sort,
    streamyStatsServerUrl,
  ] as const;

export const watchlistItemIdsQueryKey = (
  watchlistId: number | undefined,
  jellyfinServerId: string | undefined,
  streamyStatsServerUrl: string | undefined,
) =>
  [
    "streamystats",
    "watchlist",
    watchlistId,
    "itemIds",
    jellyfinServerId,
    streamyStatsServerUrl,
  ] as const;

export const watchlistItemsQueryKey = (
  watchlistId: number | undefined,
  jellyfinServerId: string | undefined,
  params: GetWatchlistItemsParams | undefined,
  streamyStatsServerUrl: string | undefined,
) =>
  [
    "streamystats",
    "watchlistItems",
    watchlistId,
    jellyfinServerId,
    params?.type,
    params?.sort,
    streamyStatsServerUrl,
  ] as const;

function findCachedWatchlistMetadata(
  queryClient: QueryClient,
  watchlistId: number | undefined,
  streamyStatsServerUrl: string | undefined,
  userId: string | undefined,
): StreamystatsWatchlist | undefined {
  if (!watchlistId || !streamyStatsServerUrl) return undefined;
  const allWatchlists = queryClient.getQueryData<StreamystatsWatchlist[]>([
    "streamystats",
    "watchlists",
    streamyStatsServerUrl,
    userId,
  ]);
  const fromAll = allWatchlists?.find((w) => w.id === watchlistId);
  if (fromAll) return fromAll;

  const promotedQueries = queryClient.getQueriesData<StreamystatsWatchlist[]>({
    queryKey: ["streamystats", "promotedWatchlists"],
  });
  for (const [key, list] of promotedQueries) {
    if (key[3] !== streamyStatsServerUrl || !Array.isArray(list)) continue;
    const match = list.find((w) => w.id === watchlistId);
    if (match) return match;
  }
  return undefined;
}

/**
 * Hook to check if Streamystats is configured
 */
export const useStreamystatsEnabled = () => {
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  return Boolean(streamyStatsServerUrl);
};

/**
 * Hook to get the Jellyfin server ID needed for Streamystats API calls.
 * Reads `user.ServerId` synchronously when available, only falling back to
 * `getPublicSystemInfo` if `ServerId` is missing on the user object.
 */
export const useJellyfinServerId = () => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const streamystatsEnabled = useStreamystatsEnabled();
  const userServerId = user?.ServerId ?? undefined;

  const { data: serverInfo, isLoading } = useQuery({
    queryKey: ["jellyfin", "serverInfo"],
    queryFn: async (context): Promise<PublicSystemInfo | null> => {
      if (!api) return null;
      const response = await getSystemApi(api).getPublicSystemInfo({
        signal: phoneSignal(context, Platform.isTV),
      });
      return response.data;
    },
    enabled: Boolean(api) && streamystatsEnabled && !userServerId,
    staleTime: 60 * 60 * 1000, // 1 hour
  });

  return {
    jellyfinServerId: userServerId ?? serverInfo?.Id ?? undefined,
    isLoading: !userServerId && isLoading,
  };
};

/**
 * Hook to get all watchlists (own + public)
 */
export const useWatchlistsQuery = () => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const streamystatsEnabled = Boolean(streamyStatsServerUrl);

  return useQuery({
    queryKey: ["streamystats", "watchlists", streamyStatsServerUrl, user?.Id],
    queryFn: async (context): Promise<StreamystatsWatchlist[]> => {
      if (!streamyStatsServerUrl || !api?.accessToken) {
        return [];
      }

      const streamystatsApi = createStreamystatsApi({
        serverUrl: streamyStatsServerUrl,
        jellyfinToken: api.accessToken,
      });

      const response = await streamystatsApi.getWatchlists(
        phoneSignal(context, Platform.isTV),
      );
      return response.data || [];
    },
    enabled: streamystatsEnabled && Boolean(api?.accessToken),
    staleTime: Freshness.default,
  });
};

/**
 * Hook to get a single watchlist with its items
 */
export const useWatchlistDetailQuery = (
  watchlistId: number | undefined,
  params?: GetWatchlistItemsParams,
) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const streamystatsEnabled = Boolean(streamyStatsServerUrl);
  const { jellyfinServerId } = useJellyfinServerId();

  return useQuery<StreamystatsWatchlist | null>({
    queryKey: watchlistDetailQueryKey(
      watchlistId,
      params,
      streamyStatsServerUrl,
    ),
    queryFn: async (context): Promise<StreamystatsWatchlist | null> => {
      if (!streamyStatsServerUrl || !api?.accessToken || !watchlistId) {
        return null;
      }

      const streamystatsApi = createStreamystatsApi({
        serverUrl: streamyStatsServerUrl,
        jellyfinToken: api.accessToken,
      });

      const response = await streamystatsApi.getWatchlistDetail(
        watchlistId,
        params,
        phoneSignal(context, Platform.isTV),
      );
      const detail = response.data || null;
      if (
        detail &&
        Array.isArray(detail.items) &&
        !params?.type &&
        !params?.sort &&
        jellyfinServerId
      ) {
        queryClient.setQueryData(
          watchlistItemIdsQueryKey(
            watchlistId,
            jellyfinServerId,
            streamyStatsServerUrl,
          ),
          detail.items.map((entry) => entry.itemId),
        );
      }
      return detail;
    },
    placeholderData: (previousData) =>
      previousData ??
      findCachedWatchlistMetadata(
        queryClient,
        watchlistId,
        streamyStatsServerUrl,
        user?.Id,
      ),
    enabled:
      streamystatsEnabled &&
      Boolean(api?.accessToken) &&
      Boolean(watchlistId) &&
      Boolean(user?.Id),
    staleTime: Freshness.default,
  });
};

/**
 * Hook to get watchlist items enriched with Jellyfin item data.
 * Shares cache keys with `StreamystatsPromotedWatchlists` and reuses item IDs
 * from `useWatchlistDetailQuery` (avoiding a duplicate `getWatchlistItemIds` RTT).
 */
export const useWatchlistItemsQuery = (
  watchlistId: number | undefined,
  params?: GetWatchlistItemsParams,
) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const { jellyfinServerId } = useJellyfinServerId();
  const streamystatsEnabled = Boolean(streamyStatsServerUrl);

  return useQuery({
    queryKey: watchlistItemsQueryKey(
      watchlistId,
      jellyfinServerId,
      params,
      streamyStatsServerUrl,
    ),
    queryFn: async (context): Promise<BaseItemDto[]> => {
      if (
        !streamyStatsServerUrl ||
        !api?.accessToken ||
        !watchlistId ||
        !jellyfinServerId ||
        !user?.Id
      ) {
        return [];
      }

      const signal = phoneSignal(context, Platform.isTV);
      const streamystatsApi = createStreamystatsApi({
        serverUrl: streamyStatsServerUrl,
        jellyfinToken: api.accessToken,
      });

      const isUnfiltered = !params?.type && !params?.sort;
      const itemIdsKey = watchlistItemIdsQueryKey(
        watchlistId,
        jellyfinServerId,
        streamyStatsServerUrl,
      );

      let itemIds: string[] | undefined;

      // Join the in-flight/cached full detail query instead of firing a second
      // Streamystats request for `?format=ids`.
      const detail = await queryClient.ensureQueryData({
        queryKey: watchlistDetailQueryKey(
          watchlistId,
          params,
          streamyStatsServerUrl,
        ),
        queryFn: async (detailContext) => {
          const response = await streamystatsApi.getWatchlistDetail(
            watchlistId,
            params,
            phoneSignal(detailContext, Platform.isTV),
          );
          return response.data || null;
        },
        staleTime: Freshness.default,
      });

      if (detail && Array.isArray(detail.items)) {
        itemIds = detail.items.map((entry) => entry.itemId);
        if (isUnfiltered) {
          queryClient.setQueryData(itemIdsKey, itemIds);
        }
      } else {
        const watchlistDetail = await streamystatsApi.getWatchlistItemIds(
          {
            watchlistId,
            jellyfinServerId,
          },
          signal,
        );
        itemIds = watchlistDetail.data?.items;
        if (itemIds && isUnfiltered) {
          queryClient.setQueryData(itemIdsKey, itemIds);
        }
      }

      if (!itemIds?.length) {
        return [];
      }

      // Fetch slimmed item details from Jellyfin
      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          ids: itemIds,
          fields: ["PrimaryImageAspectRatio"],
          enableTotalRecordCount: false,
          imageTypeLimit: 1,
          enableImageTypes: ["Primary", "Backdrop"],
        },
        { signal },
      );

      return response.data.Items || [];
    },
    enabled:
      streamystatsEnabled &&
      Boolean(api?.accessToken) &&
      Boolean(watchlistId) &&
      Boolean(jellyfinServerId) &&
      Boolean(user?.Id),
    staleTime: Freshness.default,
  });
};

/**
 * Hook to get the user's own watchlists only (for add-to-watchlist picker)
 */
export const useMyWatchlistsQuery = () => {
  const user = useAtomValue(userAtom);
  const { data: allWatchlists, ...rest } = useWatchlistsQuery();

  const myWatchlists = useMemo(() => {
    if (!allWatchlists || !user?.Id) return [];
    return allWatchlists.filter((w) => w.userId === user.Id);
  }, [allWatchlists, user?.Id]);

  return {
    data: myWatchlists,
    ...rest,
  };
};

/**
 * Hook to check which of the user's watchlists contain a specific item.
 * Fetches each watchlist's IDs in parallel under its own shared cache key
 * (`["streamystats", "watchlist", watchlistId, "itemIds", ...]`) so subsequent
 * items resolve in 0ms with zero serial N+1 requests.
 */
export const useItemInWatchlists = (itemId: string | undefined) => {
  const { data: myWatchlists, isLoading: watchlistsLoading } =
    useMyWatchlistsQuery();
  const api = useAtomValue(apiAtom);
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const { jellyfinServerId } = useJellyfinServerId();
  const streamystatsEnabled = Boolean(streamyStatsServerUrl);

  const enabled =
    streamystatsEnabled &&
    Boolean(api?.accessToken) &&
    Boolean(itemId) &&
    Boolean(jellyfinServerId);

  const combined = useQueries({
    queries: (myWatchlists ?? []).map((watchlist) => ({
      queryKey: watchlistItemIdsQueryKey(
        watchlist.id,
        jellyfinServerId,
        streamyStatsServerUrl,
      ),
      queryFn: async (context: { signal: AbortSignal }): Promise<string[]> => {
        if (!streamyStatsServerUrl || !api?.accessToken || !jellyfinServerId) {
          return [];
        }
        const streamystatsApi = createStreamystatsApi({
          serverUrl: streamyStatsServerUrl,
          jellyfinToken: api.accessToken,
        });
        try {
          const detail = await streamystatsApi.getWatchlistItemIds(
            {
              watchlistId: watchlist.id,
              jellyfinServerId,
            },
            phoneSignal(context, Platform.isTV),
          );
          return detail.data?.items ?? [];
        } catch {
          return [];
        }
      },
      enabled,
      staleTime: Freshness.default,
    })),
    combine: (results) => {
      const watchlistsContainingItem: number[] = [];
      if (itemId && myWatchlists) {
        for (let i = 0; i < myWatchlists.length; i++) {
          if (results[i]?.data?.includes(itemId)) {
            watchlistsContainingItem.push(myWatchlists[i].id);
          }
        }
      }
      return {
        data: watchlistsContainingItem,
        isLoading: results.some((r) => r.isLoading),
        isFetching: results.some((r) => r.isFetching),
      };
    },
  });

  return {
    data: combined.data,
    isLoading: watchlistsLoading || combined.isLoading,
    isFetching: combined.isFetching,
  };
};
