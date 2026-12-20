import { useQuery } from "@tanstack/react-query";
import { atom, useAtomValue } from "jotai";
import { Platform } from "react-native";
import { Freshness } from "@/constants/queryFreshness";
import {
  downloadsRefreshAtom,
  useDownloadActions,
} from "@/providers/DownloadProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { buildOfflineSeasons } from "@/utils/downloads/offline-series";
import { fetchSeriesSeasons } from "@/utils/prefetchItemRoute";

const zeroRevisionAtom = atom(0);

/**
 * A show's season list. It needs only the show's id, so the show page asks
 * for it together with the show (`silent`: started, never re-rendering the
 * caller) and the season picker reads the same request when it mounts.
 */
export function useSeriesSeasons(
  seriesId: string | null | undefined,
  isOffline: boolean,
  options: { enabled?: boolean; silent?: boolean } = {},
) {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { getDownloadedItems } = useDownloadActions();

  // Online queries must not subscribe to download changes: see series/[id].
  const offlineRevision = useAtomValue(
    isOffline ? downloadsRefreshAtom : zeroRevisionAtom,
  );

  return useQuery({
    queryKey: ["seasons", seriesId, isOffline, offlineRevision],
    queryFn: async (context) => {
      if (isOffline) {
        return buildOfflineSeasons(getDownloadedItems(), seriesId!);
      }

      if (!api || !user?.Id || !seriesId) return [];
      return fetchSeriesSeasons(
        api,
        user.Id,
        seriesId,
        // Leaving the show page before the list arrives cancels the request
        context.signal,
        Platform.isTV,
      );
    },
    staleTime: isOffline ? Infinity : Freshness.detail,
    enabled:
      options.enabled !== false &&
      (isOffline || (!!api && !!user?.Id && !!seriesId)),
    ...(options.silent ? { notifyOnChangeProps: [] } : {}),
  });
}
