import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { Freshness } from "@/constants/queryFreshness";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";

/**
 * A show's description, for a season or episode that has none of its own.
 * Season and episode items don't carry it, so it is asked for by the show's
 * id, with only the Overview field, and kept per show.
 */
export function useSeriesOverview(
  seriesId: string | null | undefined,
  enabled = true,
): string | undefined {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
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
    enabled: enabled && !!api && !!user?.Id && !!seriesId,
    staleTime: Freshness.seriesOverview,
    retry: 1,
  });
  return data || undefined;
}
