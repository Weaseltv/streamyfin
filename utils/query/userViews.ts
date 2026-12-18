import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getUserViewsApi } from "@jellyfin/sdk/lib/utils/api";
import { queryOptions } from "@tanstack/react-query";
import { Freshness } from "@/constants/queryFreshness";
import { storage } from "@/utils/mmkv";

const USER_VIEWS_SNAPSHOT_PREFIX = "userViews:v1:";

function userViewsSnapshotKey(
  basePath: string | null | undefined,
  userId: string | null | undefined,
): string | null {
  if (!basePath || !userId) return null;
  return `${USER_VIEWS_SNAPSHOT_PREFIX}${basePath.replace(/\/+$/, "")}::${userId}`;
}

function slimUserView(item: BaseItemDto): BaseItemDto {
  return {
    Id: item.Id,
    Name: item.Name,
    CollectionType: item.CollectionType,
    Type: item.Type,
    ImageTags: item.ImageTags,
    PrimaryImageAspectRatio: item.PrimaryImageAspectRatio,
  };
}

/** Read a lightweight per-user library list snapshot for cold Wave-1 boot. */
export function readUserViewsSnapshot(
  basePath: string | null | undefined,
  userId: string | null | undefined,
): BaseItemDto[] | undefined {
  const key = userViewsSnapshotKey(basePath, userId);
  if (!key) return undefined;
  try {
    const raw = storage.getString(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (
      !Array.isArray(parsed) ||
      !parsed.every(
        (entry) =>
          entry !== null &&
          typeof entry === "object" &&
          typeof entry.Id === "string",
      )
    ) {
      return undefined;
    }
    return parsed as BaseItemDto[];
  } catch {
    return undefined;
  }
}

function writeUserViewsSnapshot(
  basePath: string | null | undefined,
  userId: string | null | undefined,
  items: BaseItemDto[],
): void {
  const key = userViewsSnapshotKey(basePath, userId);
  if (!key) return;
  try {
    storage.set(key, JSON.stringify(items.map(slimUserView)));
  } catch {
    // Ignore non-fatal snapshot persistence failures.
  }
}

/** Remove a signed-out user's cached library list snapshot. */
export function clearUserViewsSnapshot(
  basePath: string | null | undefined,
  userId: string | null | undefined,
): void {
  const key = userViewsSnapshotKey(basePath, userId);
  if (!key) return;
  try {
    storage.remove(key);
  } catch {
    // Ignore storage cleanup errors.
  }
}

/**
 * The member's libraries. Home asks for them at every launch and they are
 * always in the saved cache, so every other screen that needs the list reads
 * this one query rather than asking again under a name of its own.
 */
export function userViewsQuery(
  api: Api | null,
  userId: string | undefined,
  options?: { persistSnapshot?: boolean },
) {
  const persistSnapshot = options?.persistSnapshot !== false;
  return queryOptions<BaseItemDto[] | null>({
    queryKey: ["home", "userViews", userId],
    queryFn: async ({ signal }) => {
      if (!api || !userId) return null;
      const response = await getUserViewsApi(api).getUserViews(
        { userId },
        { signal },
      );
      const items = response.data.Items || null;
      if (items && persistSnapshot) {
        writeUserViewsSnapshot(api.basePath, userId, items);
      }
      return items;
    },
    placeholderData: () =>
      persistSnapshot
        ? readUserViewsSnapshot(api?.basePath, userId)
        : undefined,
    staleTime: Freshness.catalog,
    enabled: !!api && !!userId,
  });
}
