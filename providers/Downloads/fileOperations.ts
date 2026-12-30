import { Directory, File, Paths } from "expo-file-system";
import { storage } from "@/utils/mmkv";
import { getAllDownloadedItems, getDownloadedItemById } from "./database";
import type { DownloadedItem } from "./types";
import { filePathToUri } from "./utils";

const thumbnailUriCache = new Map<string, string | undefined>();
let thumbnailCacheListenerAttached = false;

function ensureThumbnailCacheListener(): boolean {
  if (thumbnailCacheListenerAttached) return true;
  if (typeof storage.addOnValueChangedListener === "function") {
    storage.addOnValueChangedListener((key) => {
      thumbnailUriCache.delete(key);
    });
    thumbnailCacheListenerAttached = true;
    return true;
  }
  return false;
}

/**
 * Invalidate one or all cached downloaded thumbnail URIs.
 */
export function invalidateDownloadedThumbnailCache(itemId?: string): void {
  if (itemId) {
    thumbnailUriCache.delete(itemId);
  } else {
    thumbnailUriCache.clear();
  }
}

/**
 * Resolve a downloaded item's thumbnail URI for `<Image source={{ uri }}>`.
 * Supports new `file://` thumbnails saved in `Paths.document/thumbnails/` while
 * keeping full backward compatibility with legacy MMKV base64 strings.
 */
export function resolveDownloadedThumbnailUri(
  itemId: string | null | undefined,
): string | undefined {
  if (!itemId) return undefined;
  const canCache = ensureThumbnailCacheListener();
  if (canCache && thumbnailUriCache.has(itemId)) {
    return thumbnailUriCache.get(itemId);
  }
  try {
    const stored = storage.getString(itemId);
    const resolved = !stored
      ? undefined
      : stored.startsWith("file://") || stored.startsWith("data:")
        ? stored
        : `data:image/jpeg;base64,${stored}`;
    if (canCache) {
      thumbnailUriCache.set(itemId, resolved);
    }
    return resolved;
  } catch {
    return undefined;
  }
}

/**
 * Delete a video file and all associated files (subtitles, trickplay, etc.)
 */
export function deleteVideoFile(filePath: string): void {
  try {
    const videoFile = new File(filePathToUri(filePath));
    if (videoFile.exists) {
      videoFile.delete();
      console.log(`[DELETE] Video file deleted: ${filePath}`);
    }
  } catch (error) {
    console.error("Failed to delete video file:", error);
    throw error;
  }
}

/**
 * Delete all associated files for a downloaded item
 * Includes: video, subtitles, trickplay images, local thumbnail
 */
export function deleteAllAssociatedFiles(item: DownloadedItem): void {
  try {
    // Delete video file
    if (item.videoFilePath) {
      deleteVideoFile(item.videoFilePath);
    }

    // Delete subtitle files
    if (item.mediaSource?.MediaStreams) {
      for (const stream of item.mediaSource.MediaStreams) {
        if (
          stream.Type === "Subtitle" &&
          stream.DeliveryMethod === "External" &&
          stream.DeliveryUrl
        ) {
          try {
            const subtitleFilename = stream.DeliveryUrl.split("/").pop();
            if (subtitleFilename) {
              const subtitleFile = new File(Paths.document, subtitleFilename);
              if (subtitleFile.exists) {
                subtitleFile.delete();
                console.log(`[DELETE] Subtitle deleted: ${subtitleFilename}`);
              }
            }
          } catch (error) {
            console.error("[DELETE] Failed to delete subtitle:", error);
          }
        }
      }
    }

    // Delete trickplay directory
    if (item.trickPlayData?.path) {
      try {
        const trickplayDirName = item.trickPlayData.path.split("/").pop();
        if (trickplayDirName) {
          const trickplayDir = new Directory(Paths.document, trickplayDirName);
          if (trickplayDir.exists) {
            trickplayDir.delete();
            console.log(
              `[DELETE] Trickplay directory deleted: ${trickplayDirName}`,
            );
          }
        }
      } catch (error) {
        console.error("[DELETE] Failed to delete trickplay directory:", error);
      }
    }

    // Delete local file-based thumbnail if present
    const itemId = item.item?.Id;
    if (itemId) {
      try {
        const thumbFile = new File(
          new Directory(Paths.document, "thumbnails"),
          `${itemId}.jpg`,
        );
        if (thumbFile.exists) {
          thumbFile.delete();
        }
        if (storage.getString(itemId)?.startsWith("file://")) {
          storage.remove(itemId);
        }
        thumbnailUriCache.delete(itemId);
      } catch (error) {
        console.warn("[DELETE] Failed to delete thumbnail file:", error);
      }
    }
  } catch (error) {
    console.error("[DELETE] Error deleting associated files:", error);
    throw error;
  }
}

/**
 * Get the size of a downloaded item by ID
 * Includes video file size and trickplay data size
 */
export function getDownloadedItemSize(id: string): number {
  const item = getDownloadedItemById(id);
  if (!item) return 0;

  const videoSize = item.videoFileSize || 0;
  const trickplaySize = item.trickPlayData?.size || 0;

  return videoSize + trickplaySize;
}

/**
 * Calculate total size of all downloaded items.
 * Uses the cached `item.videoFileSize` fast-path (O(1) memory) when positive,
 * falling back to an OS `stat()` only to self-heal legacy items whose stored
 * `videoFileSize` is missing or 0.
 */
export function calculateTotalDownloadedSize(): number {
  const items = getAllDownloadedItems();
  return items.reduce((sum, item) => {
    // Trickplay bytes count too — getDownloadedItemSize models per-item size
    // as video + trickplay, the total must match.
    const trickplaySize = item.trickPlayData?.size ?? 0;
    if (item.videoFileSize && item.videoFileSize > 0) {
      return sum + item.videoFileSize + trickplaySize;
    }
    if (item.videoFilePath) {
      try {
        const file = new File(filePathToUri(item.videoFilePath));
        if (file.exists) {
          return sum + (file.size ?? 0) + trickplaySize;
        }
      } catch (error) {
        console.warn("Failed to stat downloaded file for size:", error);
      }
    }
    return sum + (item.videoFileSize ?? 0) + trickplaySize;
  }, 0);
}
