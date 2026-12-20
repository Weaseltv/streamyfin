import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { Freshness } from "@/constants/queryFreshness";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";

/**
 * A show's description, for a season or episode that has none of its own.
 * Season and episode items don't carry it, so it is asked for by the show's
 * id, with only the Overview field, and kept per show.
 *
 * When the show's own detail record is already in React Query cache (e.g.
 * an episode opened from its Show page), seed `initialData` from it to avoid
 * a redundant RTT-2 network call.
 */
export function useSeriesOverview(
  seriesId: string | null | undefined,
  enabled = true,
): string | undefined {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();

  const cachedSeriesKey = seriesId
    ? (["series", seriesId, false, 0] as const)
    : null;
  const cachedSeries = cachedSeriesKey
    ? queryClient.getQueryData<BaseItemDto | null>(cachedSeriesKey)
    : undefined;
  const cachedSeriesState =
    cachedSeriesKey && cachedSeries !== undefined
      ? queryClient.getQueryState(cachedSeriesKey)
      : undefined;
  const initialOverview =
    cachedSeries && cachedSeries.Overview !== undefined
      ? (cachedSeries.Overview ?? "")
      : undefined;

  const { data } = useQuery({
    queryKey: ["seriesOverview", api?.basePath, user?.Id, seriesId],
    queryFn: async ({ signal }) => {
      const response = await getItemsApi(api!).getItems(
        {
          userId: user!.Id,
          ids: [seriesId!],
          fields: ["Overview"],
          enableImages: false,
          enableUserData: false,
          enableTotalRecordCount: false,
        },
        { signal },
      );
      return response.data.Items?.[0]?.Overview ?? "";
    },
    initialData: initialOverview,
    initialDataUpdatedAt:
      initialOverview !== undefined
        ? cachedSeriesState?.dataUpdatedAt
        : undefined,
    enabled: enabled && !!api && !!user?.Id && !!seriesId,
    staleTime: Freshness.seriesOverview,
    retry: 1,
  });
  return data || undefined;
}
