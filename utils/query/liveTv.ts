import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getLiveTvApi } from "@jellyfin/sdk/lib/utils/api";
import { queryOptions } from "@tanstack/react-query";

export const LIVE_TV_CHANNELS_LIMIT = 500;
export const LIVE_TV_GUIDE_PAGE_SIZE = 20;
export const LIVE_TV_INITIAL_WINDOW_HOURS = 6;
const LIVE_TV_CHANNELS_STALE_MS = 10 * 60 * 1000;
const LIVE_TV_PROGRAMS_STALE_MS = 5 * 60 * 1000;
const GUIDE_BUCKET_MS = 15 * 60 * 1000;

/** Per-server, per-user cache key shared by LiveTV layout prefetch, Guide, and Channels. */
export function liveTvChannelsQueryKey(
  basePath: string | null | undefined,
  userId: string | null | undefined,
) {
  return ["livetv", "channels", basePath, userId] as const;
}

/**
 * Shared LiveTV channels query prefetched when LiveTV opens and reused by both
 * the Guide (paginated slice) and Channels tabs.
 */
export function liveTvChannelsQuery(
  api: Api | null | undefined,
  userId: string | null | undefined,
) {
  return queryOptions<BaseItemDtoQueryResult>({
    queryKey: liveTvChannelsQueryKey(api?.basePath, userId),
    queryFn: async ({ signal }) => {
      const res = await getLiveTvApi(api!).getLiveTvChannels(
        {
          startIndex: 0,
          limit: LIVE_TV_CHANNELS_LIMIT,
          enableFavoriteSorting: true,
          userId: userId ?? undefined,
          addCurrentProgram: false,
          enableUserData: false,
          enableImageTypes: ["Primary"],
          imageTypeLimit: 1,
        },
        { signal },
      );
      return res.data;
    },
    enabled: !!api && !!userId,
    staleTime: LIVE_TV_CHANNELS_STALE_MS,
  });
}

/** Stable 15-minute bucket string so Guide warm visits hit the React Query cache. */
export function liveTvGuideTimeBucket(now: Date | number = Date.now()): string {
  const ms = typeof now === "number" ? now : now.getTime();
  return String(Math.floor(ms / GUIDE_BUCKET_MS));
}

/** Compute the EPG query window (6h initial slice or full remaining day). */
export function liveTvGuideProgramWindow(
  gridStart: Date,
  fullDay: boolean,
): { minEndDate: string; maxStartDate: string } {
  const endOfDay = new Date(gridStart.getTime());
  endOfDay.setHours(23, 59, 59, 999);

  const windowEndMs = fullDay
    ? endOfDay.getTime()
    : Math.min(
        endOfDay.getTime(),
        gridStart.getTime() + LIVE_TV_INITIAL_WINDOW_HOURS * 3600_000,
      );

  return {
    minEndDate: gridStart.toISOString(),
    maxStartDate: new Date(windowEndMs).toISOString(),
  };
}

/** Pre-group flat EPG programs into a `Map<channelId, BaseItemDto[]>` in one O(N) pass. */
export function groupProgramsByChannel(
  items: readonly BaseItemDto[] | null | undefined,
): Map<string, BaseItemDto[]> {
  const map = new Map<string, BaseItemDto[]>();
  if (!items) return map;
  for (const item of items) {
    const channelId = item.ChannelId;
    if (!channelId) continue;
    const list = map.get(channelId);
    if (list) {
      list.push(item);
    } else {
      map.set(channelId, [item]);
    }
  }
  return map;
}

/** Shared EPG programs query options for the active Guide page and page+1 prefetch. */
export function liveTvGuideProgramsQueryOptions(
  api: Api | null | undefined,
  userId: string | null | undefined,
  params: {
    bucketKey: string;
    page: number;
    channelIds: readonly string[];
    gridStart: Date;
    fullDay: boolean;
  },
) {
  const { bucketKey, page, channelIds, gridStart, fullDay } = params;
  return queryOptions<BaseItemDtoQueryResult>({
    queryKey: [
      "livetv",
      "programs",
      api?.basePath,
      userId,
      bucketKey,
      page,
      fullDay ? "full" : "initial",
    ] as const,
    queryFn: async ({ signal }) => {
      const { minEndDate, maxStartDate } = liveTvGuideProgramWindow(
        gridStart,
        fullDay,
      );
      const res = await getLiveTvApi(api!).getPrograms(
        {
          getProgramsDto: {
            MaxStartDate: maxStartDate,
            MinEndDate: minEndDate,
            ChannelIds: [...channelIds],
            ImageTypeLimit: 1,
            EnableImages: false,
            SortBy: ["StartDate"],
            EnableTotalRecordCount: false,
            EnableUserData: false,
          },
        },
        { signal },
      );
      return res.data;
    },
    enabled: !!api && !!userId && channelIds.length > 0,
    staleTime: LIVE_TV_PROGRAMS_STALE_MS,
  });
}
