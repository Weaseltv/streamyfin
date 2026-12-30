import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi, getUserLibraryApi } from "@jellyfin/sdk/lib/utils/api";
import { AxiosError } from "axios";
import { useAtomValue } from "jotai";
import { useDownloadActions } from "@/providers/DownloadProvider";
import { apiAtom, userAtom } from "../providers/JellyfinProvider";
import { useNetworkStatus } from "./useNetworkStatus";

/**
 * This hook is used to sync the playback state of a downloaded item with the server
 * when the application comes back online after being used offline.
 */
export const useTwoWaySync = () => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { getDownloadedItemById, updateDownloadedItem } = useDownloadActions();
  const { isConnected } = useNetworkStatus();

  /**
   * Syncs the playback state of an offline item with the server.
   * It determines if the local or remote state is more recent and applies the necessary update.
   *
   * @returns A Promise<boolean> indicating whether a server update was made (true) or not (false).
   */
  const syncPlaybackState = async (
    itemId: string,
    timeoutMs?: number,
  ): Promise<boolean> => {
    if (!api || !user || !isConnected) {
      // Cannot sync if offline or not logged in
      return false;
    }

    if (!getDownloadedItemById(itemId)) return false;

    const fetchRemoteItem = async (): Promise<BaseItemDto | undefined> => {
      try {
        return (
          await getUserLibraryApi(api).getItem(
            { itemId, userId: user.Id },
            timeoutMs ? { timeout: timeoutMs } : undefined,
          )
        ).data;
      } catch (error) {
        // A 404 means the item was deleted server-side while still downloaded
        // locally, there is nothing to sync and no error worth surfacing.
        if (!(error instanceof AxiosError && error.response?.status === 404)) {
          console.error(
            "Failed to fetch remote item during syncPlaybackState:",
            error,
          );
        }
        return undefined;
      }
    };
    const remoteItem = await fetchRemoteItem();
    // Read only now: the download may have been deleted, downloaded again or
    // watched further while the server answered.
    const localItem = getDownloadedItemById(itemId);
    if (!remoteItem || !localItem) return false;
    // Another profile opened in the meantime: the answer isn't theirs.
    if (localItem.progressUserId !== user.Id) return false;

    const localLastPlayed = localItem.item.UserData?.LastPlayedDate
      ? new Date(localItem.item.UserData.LastPlayedDate)
      : new Date(0);
    const remoteLastPlayed = remoteItem.UserData?.LastPlayedDate
      ? new Date(remoteItem.UserData.LastPlayedDate)
      : new Date(0);

    // If the remote item has been played more recently, we take the server's version as the source of truth.
    if (remoteLastPlayed > localLastPlayed) {
      updateDownloadedItem(itemId, {
        ...localItem,
        item: {
          ...localItem.item,
          UserData: {
            ...localItem.item.UserData,
            LastPlayedDate: remoteItem.UserData?.LastPlayedDate,
            PlaybackPositionTicks: remoteItem.UserData?.PlaybackPositionTicks,
            Played: remoteItem.UserData?.Played,
            PlayedPercentage: remoteItem.UserData?.PlayedPercentage,
          },
        },
      });
      return false;
    } else if (remoteLastPlayed < localLastPlayed) {
      // Since we're this is the source of truth, essentially need to make sure the played status matches the local item.
      try {
        await getItemsApi(api).updateItemUserData(
          {
            itemId: localItem.item.Id!,
            userId: user.Id,
            updateUserItemDataDto: {
              Played: localItem.item.UserData?.Played,
              PlaybackPositionTicks:
                localItem.item.UserData?.PlaybackPositionTicks,
              PlayedPercentage: localItem.item.UserData?.PlayedPercentage,
              LastPlayedDate: localItem.item.UserData?.LastPlayedDate,
            },
          },
          timeoutMs ? { timeout: timeoutMs } : undefined,
        );
      } catch (error) {
        console.error(
          "Failed to update item user data during syncPlaybackState:",
          error,
        );
        // The write never reached the server, so the caller must not treat
        // this as a successful update.
        return false;
      }
      return true;
    }
    return false;
  };

  return { syncPlaybackState };
};
