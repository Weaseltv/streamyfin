import { useCallback, useRef } from "react";
import { useNetworkAwareQueryClient } from "@/hooks/useNetworkAwareQueryClient";
import { useDownloadActions } from "@/providers/DownloadProvider";
import { clearJustWatchItems } from "@/utils/justWatchLists";
import { useTwoWaySync } from "./useTwoWaySync";

const QUERIES_TO_INVALIDATE = [
  ["item"],
  ["resumeItems"],
  ["continueWatching"],
  ["nextUp-all"],
  ["nextUp"],
  ["episodes"],
  ["seasons"],
  ["series"],
  ["AllEpisodes"],
  ["actor"],
  ["home"],
  ["downloadedItems"],
] as const;

/**
 * Brings watch progress on downloaded titles and on the server in line, both
 * ways. Resolves to true when the server took anything from this phone.
 */
export function useSyncDownloadedPlayback() {
  const { getDownloadedItems } = useDownloadActions();
  const { syncPlaybackState } = useTwoWaySync();
  const syncPlaybackStateRef = useRef(syncPlaybackState);
  syncPlaybackStateRef.current = syncPlaybackState;

  return useCallback(async (): Promise<boolean> => {
    const downloadedFiles = getDownloadedItems();
    if (!downloadedFiles) return false;
    // allSettled: one item failing to sync must not reject the whole batch
    // (the callers fire-and-forget this promise).
    const syncResults = await Promise.allSettled(
      downloadedFiles.map((downloadedItem) =>
        syncPlaybackStateRef.current(downloadedItem.item.Id!),
      ),
    );
    // syncPlaybackState handles its own errors and resolves to a boolean;
    // a rejection here is an unexpected bug worth surfacing.
    for (const result of syncResults) {
      if (result.status === "rejected") {
        console.error("Unexpected syncPlaybackState rejection:", result.reason);
      }
    }
    return syncResults.some(
      (result) => result.status === "fulfilled" && result.value,
    );
  }, [getDownloadedItems]);
}

/**
 * useRevalidatePlaybackProgressCache invalidates queries related to playback progress.
 */
export function useInvalidatePlaybackProgressCache() {
  const queryClient = useNetworkAwareQueryClient();
  const syncDownloadedPlayback = useSyncDownloadedPlayback();

  /**
   * @param force when true, invalidate even if onlineManager reports offline.
   * Pass this for an explicit user-initiated refresh: pulling to refresh IS the
   * user asserting they want fresh data, and silently resolving because a
   * reachability heuristic says otherwise renders a spinner that changes
   * nothing and reports no error. The automatic callers leave it false so
   * genuinely offline sessions keep their cache.
   */
  const revalidate = useCallback(
    async (force = false) => {
      // .bind is required: queryClient is a Proxy over a QueryClient that uses
      // private (#) fields, so an unbound reference throws on call.
      const invalidate = force
        ? queryClient.forceInvalidateQueries.bind(queryClient)
        : queryClient.invalidateQueries.bind(queryClient);

      const invalidateAll = async () => {
        // Home's JustWatch rows keep whole items, watched marks included
        clearJustWatchItems();
        await Promise.all(
          QUERIES_TO_INVALIDATE.map((queryKey) =>
            invalidate({ queryKey: [...queryKey] }),
          ),
        );
      };

      // We Invalidate all the queries to the latest server versions
      await invalidateAll();
      // And again in case the sync updated the server's playback progress.
      if (await syncDownloadedPlayback()) await invalidateAll();
    },
    [queryClient, syncDownloadedPlayback],
  );

  return revalidate;
}
