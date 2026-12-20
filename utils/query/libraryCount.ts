import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  BaseItemKind,
  CollectionType,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { queryOptions } from "@tanstack/react-query";
import { Freshness } from "@/constants/queryFreshness";

/** Maps a Jellyfin library's CollectionType to the item kind counted under it. */
export function libraryCountItemType(
  collectionType: CollectionType | string | null | undefined,
): BaseItemKind | undefined {
  if (collectionType === "movies") return "Movie";
  if (collectionType === "tvshows") return "Series";
  if (collectionType === "boxsets") return "BoxSet";
  if (collectionType === "playlists") return "Playlist";
  if (collectionType === "homevideos") return "Video";
  if (collectionType === "musicvideos") return "MusicVideo";
  if (collectionType === "livetv") return "TvChannel";
  return undefined;
}

/**
 * Per-server, per-user cache key for a library's item count.
 * Persisted at priority 1 in `offlinePersistence.ts` (<1 KB total across all
 * libraries) and invalidated by `LibraryChanged` via `playbackRefresh.ts`.
 */
export function libraryCountQueryKey(
  basePath: string | null | undefined,
  userId: string | null | undefined,
  libraryId: string | null | undefined,
) {
  return ["library-count", basePath, userId, libraryId] as const;
}

/**
 * Shared query options for LibraryItemCard, NeonTabBar intent prefetch, and
 * Home idle pre-warming.
 *
 * BoxSets and Playlists sit directly under their virtual folders: avoiding
 * recursive scans prevents multi-second SQLite counts over every nested child.
 */
export function libraryCountQueryOptions(
  api: Api | null | undefined,
  userId: string | null | undefined,
  library: Pick<BaseItemDto, "Id" | "CollectionType">,
  options?: { enabled?: boolean },
) {
  const itemType = libraryCountItemType(library.CollectionType);
  const recursive =
    library.CollectionType !== "boxsets" &&
    library.CollectionType !== "playlists";
  return queryOptions({
    queryKey: libraryCountQueryKey(api?.basePath, userId, library.Id),
    queryFn: async ({ signal }) => {
      if (!api || !userId || !library.Id) return undefined;
      const response = await getItemsApi(api).getItems(
        {
          userId,
          parentId: library.Id,
          recursive,
          limit: 0,
          enableImages: false,
          enableUserData: false,
          includeItemTypes: itemType ? [itemType] : undefined,
        },
        { signal },
      );
      return response.data.TotalRecordCount;
    },
    enabled: (options?.enabled ?? true) && !!api && !!userId && !!library.Id,
    staleTime: Freshness.libraryCount,
  });
}
