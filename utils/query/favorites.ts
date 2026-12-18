import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  BaseItemKind,
  ItemSortBy,
  SortOrder,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { infiniteQueryOptions } from "@tanstack/react-query";
import { Freshness } from "@/constants/queryFreshness";
import { assertNotAborted } from "@/utils/async/abort";

export const FAVORITES_PREFIX = ["home", "favorites"] as const;

export const WATCHLIST_PAGE_SIZE = 24;

export type WatchlistBrowseType = "All" | "Movie" | "Series";

/** ALL / MOVIES / SHOWS as the TV's Watchlist reads them (SHOWS covers seasons and episodes). */
export const WATCHLIST_TYPES: Record<WatchlistBrowseType, BaseItemKind[]> = {
  All: [
    "Movie",
    "Series",
    "Season",
    "Episode",
    "Video",
    "BoxSet",
    "MusicVideo",
  ],
  Movie: ["Movie"],
  Series: ["Series", "Season", "Episode"],
};

export type WatchlistGridPage = {
  items: BaseItemDto[];
  total: number;
};

export const favoriteScope = (
  server: string | undefined,
  userId: string | null | undefined,
) => [...FAVORITES_PREFIX, server ?? "", userId ?? ""] as const;

export function watchlistGridQueryKey(
  server: string | undefined,
  userId: string | null | undefined,
  type: WatchlistBrowseType = "All",
  sortBy: ItemSortBy = "SortName",
  sortOrder: SortOrder = "Ascending",
) {
  return [
    ...favoriteScope(server, userId),
    "grid",
    type,
    sortBy,
    sortOrder,
  ] as const;
}

/**
 * Shared query options for WatchlistGrid, NeonTabBar intent prefetch, and Home
 * idle prefetch so all three target the exact same cache entry and page size.
 */
export function watchlistGridQueryOptions({
  api,
  userId,
  server,
  type = "All",
  sortBy = "SortName",
  sortOrder = "Ascending",
  pageSize = WATCHLIST_PAGE_SIZE,
}: {
  api: Api | null | undefined;
  userId: string | null | undefined;
  server?: string | undefined;
  type?: WatchlistBrowseType;
  sortBy?: ItemSortBy;
  sortOrder?: SortOrder;
  pageSize?: number;
}) {
  const resolvedServer = server || api?.basePath;
  const normalizedSortBy: ItemSortBy[] =
    sortBy === "SortName" ? ["SortName"] : [sortBy, "SortName"];
  return infiniteQueryOptions({
    queryKey: watchlistGridQueryKey(
      resolvedServer,
      userId,
      type,
      sortBy,
      sortOrder,
    ),
    queryFn: async ({ pageParam, signal }): Promise<WatchlistGridPage> => {
      if (!api || !userId) return { items: [], total: 0 };
      const response = await getItemsApi(api).getItems(
        {
          userId,
          recursive: true,
          isFavorite: true,
          includeItemTypes: WATCHLIST_TYPES[type],
          sortBy: normalizedSortBy,
          sortOrder: [sortOrder],
          fields: [
            "PrimaryImageAspectRatio",
            "ChildCount",
            "SortName",
            "DateCreated",
          ],
          imageTypeLimit: 1,
          enableImageTypes: ["Primary", "Backdrop"],
          startIndex: pageParam,
          limit: pageSize,
        },
        { signal },
      );
      return {
        items: response.data.Items ?? [],
        total: response.data.TotalRecordCount ?? 0,
      };
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return lastPage.items.length === pageSize && loaded < lastPage.total
        ? loaded
        : undefined;
    },
    staleTime: Freshness.detail,
    enabled: !!api && !!userId,
  });
}

type CountState = { isSuccess: boolean; data?: number };

export function favoriteRailVisible(count: {
  isPending: boolean;
  data?: number;
}) {
  return !count.isPending && count.data !== 0;
}

/** Initial count settlement must never cancel the newly mounted rails. */
export function favoriteCountChanged(
  previous: number | undefined,
  next: CountState,
) {
  return previous !== undefined && next.isSuccess && previous !== next.data;
}

export function favoriteRailNeedsRefresh(
  query: { fetchStatus: string; dataUpdatedAt: number },
  countUpdatedAt: number,
) {
  return query.fetchStatus === "idle" && query.dataUpdatedAt < countUpdatedAt;
}

/** Counts are authoritative only after both endpoints succeed. */
export function favoriteTotals(items: CountState, people: CountState) {
  const ready = items.isSuccess && people.isSuccess;
  const total =
    items.data !== undefined && people.data !== undefined
      ? items.data + people.data
      : undefined;
  return { ready, total, empty: ready && total === 0 };
}

/** One Watchlist's requests, including retries, share two cancellable slots. */
export class FavoriteRequestQueue {
  private active = 0;
  private waiting: (() => void)[] = [];

  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    assertNotAborted(signal);
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        this.waiting = this.waiting.filter((start) => start !== begin);
        reject(signal.reason ?? new Error("Favourite request cancelled"));
      };
      const begin = () => {
        signal.removeEventListener("abort", abort);
        this.active++;
        resolve();
      };
      if (this.active < 2) begin();
      else {
        this.waiting.push(begin);
        signal.addEventListener("abort", abort, { once: true });
      }
    });
    try {
      assertNotAborted(signal);
      return await work();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}
