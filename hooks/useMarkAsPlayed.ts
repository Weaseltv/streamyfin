import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getPlaystateApi } from "@jellyfin/sdk/lib/utils/api";
import { useQueryClient } from "@tanstack/react-query";
import { useStore } from "jotai";
import { useCallback } from "react";
import { useDownloadActions } from "@/providers/DownloadProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useUndismissNextUp } from "@/utils/atoms/dismissedNextUp";
import { useHaptic } from "./useHaptic";
import { useNetworkStatus } from "./useNetworkStatus";
import { useInvalidatePlaybackProgressCache } from "./useRevalidatePlaybackProgressCache";

export const useMarkAsPlayed = (items: BaseItemDto[], throwOnError = false) => {
  const queryClient = useQueryClient();
  const store = useStore();
  const lightHapticFeedback = useHaptic("light");
  const { isConnected } = useNetworkStatus();
  const { getDownloadedItemById, updateDownloadedItem } = useDownloadActions();
  const invalidatePlaybackProgressCache = useInvalidatePlaybackProgressCache();
  const undismissSeriesFromNextUp = useUndismissNextUp();

  const toggle = useCallback(
    async (played: boolean) => {
      lightHapticFeedback();

      const api = store.get(apiAtom);
      const user = store.get(userAtom);
      // The server can answer after someone else opened their profile. What
      // follows the answer then has to be left out: it would act as them.
      const stillOwns = () =>
        store.get(apiAtom) === api && store.get(userAtom)?.Id === user?.Id;
      const itemIds = items.map((item) => item.Id).filter(Boolean) as string[];

      const previousQueriesByItemId = itemIds.map((itemId) => ({
        itemId,
        queries: queryClient.getQueriesData<BaseItemDto | null>({
          queryKey: ["item", itemId],
        }),
      }));

      for (const itemId of itemIds) {
        queryClient.setQueriesData<BaseItemDto | null | undefined>(
          { queryKey: ["item", itemId] },
          (old) => {
            // The prefix also matches ["item", id, "people"] (an array); see
            // useFavorite. Only patch caches that actually hold an item.
            if (!old || Array.isArray(old)) return old;
            return {
              ...old,
              UserData: {
                ...old.UserData,
                Played: played,
                PlaybackPositionTicks: 0,
                PlayedPercentage: 0,
              },
            };
          },
        );
      }

      const markOne = async (itemId: string) => {
        const localItem = getDownloadedItemById(itemId);
        if (localItem) {
          updateDownloadedItem(itemId, {
            ...localItem,
            item: {
              ...localItem.item,
              UserData: {
                ...localItem.item.UserData,
                Played: played,
                PlaybackPositionTicks: 0,
                PlayedPercentage: 0,
                LastPlayedDate: new Date().toISOString(),
              },
            },
          });
          queryClient.invalidateQueries({ queryKey: ["item", itemId] });
          queryClient.invalidateQueries({ queryKey: ["episodes"] });
        }

        if (isConnected && api && user) {
          try {
            if (played) {
              await getPlaystateApi(api).markPlayedItem({
                itemId,
                userId: user.Id,
              });
            } else {
              await getPlaystateApi(api).markUnplayedItem({
                itemId,
                userId: user.Id,
              });
            }
          } catch (error) {
            console.error(
              `Failed to mark item as ${played ? "played" : "unplayed"} on server`,
              error,
            );
            throw error;
          }
        }
      };

      // Process all items
      try {
        await Promise.all(
          items.map((item) => {
            if (!item.Id) return Promise.resolve();
            return markOne(item.Id);
          }),
        );
        // Clear the shared dismissal only after the played operation succeeds.
        if (played && stillOwns()) {
          await Promise.all(
            items
              .filter((item) => item.Type === "Episode")
              .map((item) =>
                undismissSeriesFromNextUp(item.SeriesId).catch(() => {}),
              ),
          );
        }
      } catch (error) {
        if (stillOwns()) {
          for (const { queries } of previousQueriesByItemId) {
            for (const [queryKey, data] of queries) {
              queryClient.setQueryData(queryKey, data);
            }
          }
        }
        if (throwOnError) throw error;
      } finally {
        if (stillOwns()) {
          const revalidation = invalidatePlaybackProgressCache();
          if (throwOnError) void revalidation.catch(() => {});
          else await revalidation;
          for (const itemId of itemIds) {
            queryClient.invalidateQueries({ queryKey: ["item", itemId] });
          }
        }
      }
    },
    [
      getDownloadedItemById,
      invalidatePlaybackProgressCache,
      isConnected,
      items,
      lightHapticFeedback,
      queryClient,
      store,
      throwOnError,
      undismissSeriesFromNextUp,
      updateDownloadedItem,
    ],
  );

  return toggle;
};
