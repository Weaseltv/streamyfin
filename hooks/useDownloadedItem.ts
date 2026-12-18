import { atom, useAtomValue } from "jotai";
import { Platform } from "react-native";
import { downloadsRefreshAtom } from "@/providers/DownloadProvider";
import { getAllDownloadedItems } from "@/providers/Downloads/database";

/** All completed downloads, recomputed only when completed downloads change. */
export const downloadedItemsAtom = atom((get) => {
  get(downloadsRefreshAtom);
  if (Platform.isTV) return [];
  return getAllDownloadedItems();
});

/** Single shared Set of downloaded item IDs — replaces per-card derived atoms. */
export const downloadedIdsAtom = atom((get) => {
  const items = get(downloadedItemsAtom);
  const ids = new Set<string>();
  for (const entry of items) {
    if (entry.item.Id) ids.add(entry.item.Id);
  }
  return ids;
});

/** Lightweight boolean selector for screens that only care whether any download exists. */
export const hasDownloadsAtom = atom((get) => get(downloadedIdsAtom).size > 0);

/** Progress events do not change completed-download status. */
export const useDownloadedItem = (id?: string | null): boolean => {
  const downloadedIds = useAtomValue(downloadedIdsAtom);
  if (Platform.isTV || !id) return false;
  return downloadedIds.has(id);
};
