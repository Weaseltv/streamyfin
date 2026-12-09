import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  countNewEpisodes,
  hasNewEpisodeCount,
} from "@/utils/jellyfin/recentlyAdded";

/**
 * Query root for the counts. Not one of the roots saved for offline use: a
 * count is only kept while Home is open. Pulling Home to refresh asks again.
 */
export const NEW_EPISODE_COUNT_ROOT = "recentlyAddedNewCount";

/**
 * How many episodes a Recently Added Season or Series card's latest batch
 * holds ("26 New"). Undefined while it loads, if it failed, and for any
 * other card; the card then shows no count, never an unwatched total.
 * Kept per card id for as long as Home is open.
 */
export function useNewEpisodeCount(
  item: Pick<BaseItemDto, "Id" | "Type">,
): number | undefined {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { data } = useQuery({
    queryKey: [NEW_EPISODE_COUNT_ROOT, api?.basePath, user?.Id, item.Id],
    queryFn: ({ signal }) =>
      countNewEpisodes(async (startIndex, limit) => {
        const response = await getItemsApi(api!).getItems(
          {
            userId: user!.Id,
            parentId: item.Id!,
            recursive: true,
            includeItemTypes: ["Episode"],
            fields: ["DateCreated"],
            sortBy: ["DateCreated"],
            sortOrder: ["Descending"],
            startIndex,
            limit,
            enableImages: false,
            enableUserData: false,
            enableTotalRecordCount: false,
          },
          { signal },
        );
        return (response.data.Items ?? []).map(
          (episode) => episode.DateCreated,
        );
      }),
    enabled: !!api && !!user?.Id && !!item.Id && hasNewEpisodeCount(item),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60 * 1000,
    retry: 1,
  });
  return data;
}
