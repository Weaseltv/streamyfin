import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import {
  onlineManager,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { NEW_EPISODE_COUNT_ROOT } from "@/utils/jellyfin/showCards";
import { clearJustWatchItems } from "@/utils/justWatchLists";

export const PROGRESSION_QUERY_KEYS = [
  ["home", "continueAndNextUp"],
  ["kidHome", "continue"],
  ["kidHome", "watchAgain"],
  ["home", "resumeItems"],
  ["home", "nextUp-all"],
  ["home", "hero"],
  ["home", "heroItems"],
  ["resumeItems"],
  ["continueWatching"],
  ["nextUp-all"],
  ["nextUp"],
] as const;

const LIBRARY_ROOTS = new Set([
  "home",
  // Recently Added's "N New": new episodes change the count, not the card id
  NEW_EPISODE_COUNT_ROOT,
  "kidHome",
  "library-items",
  "library-recommended",
  "library-count",
  "collection-counts",
  "collection-items",
  "actor",
  "nextUp-all",
  "nextUp",
  "resumeItems",
  "seasons",
  "episodes",
]);
const SERIES_ROOTS = new Set(["series", "seasons", "episodes", "AllEpisodes"]);

export function isItemMetadataKey(key: QueryKey, itemIds: ReadonlySet<string>) {
  if (key[0] !== "item" || typeof key[1] !== "string" || !itemIds.has(key[1]))
    return false;
  // People-only queries cannot change when playback progress changes.
  const fields = key[2];
  return !(
    Array.isArray(fields) &&
    fields.length === 1 &&
    fields[0] === "People"
  );
}

/** One queue per real QueryClient, shared by navigation and WebSocket echoes. */
export class PlaybackRefreshQueue {
  private held = false;
  private holdListeners = new Set<(held: boolean) => void>();
  get isHeld() {
    return this.held;
  }
  subscribeHold(listener: (held: boolean) => void) {
    this.holdListeners.add(listener);
    return () => {
      this.holdListeners.delete(listener);
    };
  }
  private draining = false;
  private progression = false;
  private library = false;
  private itemIds = new Set<string>();
  private seriesIds = new Set<string>();
  /** An id came in that no cached item explains: any show may be affected. */
  private unknownSeries = false;
  private reports = new Set<Promise<unknown>>();
  private downloadSync = new Map<string, () => Promise<unknown>>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private client: QueryClient) {}

  open() {
    this.held = true;
    for (const listener of this.holdListeners) listener(true);
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Called by the outer native stack's closing transitionEnd, not focus. */
  close() {
    this.held = false;
    for (const listener of this.holdListeners) listener(false);
    // Give the stop echo the same quiet window as other UserDataChanged bursts.
    this.schedule();
  }

  userDataChanged(ids: readonly string[] = []) {
    this.progression = true;
    for (const id of ids) {
      this.itemIds.add(id);
      let known = false;
      for (const [, item] of this.client.getQueriesData<BaseItemDto>({
        queryKey: ["item", id],
      })) {
        if (!item?.Type) continue;
        known = true;
        if (item.SeriesId) this.seriesIds.add(item.SeriesId);
        if (item.Type === "Series") this.seriesIds.add(id);
      }
      if (!known) this.unknownSeries = true;
    }
    this.schedule();
  }

  libraryChanged() {
    this.library = true;
    this.schedule(1000);
  }

  stopped(
    item: BaseItemDto,
    positionTicks: number,
    report: Promise<unknown>,
    sync?: () => Promise<unknown>,
  ) {
    if (!item.Id) return;
    this.progression = true;
    this.itemIds.add(item.Id);
    if (item.SeriesId) this.seriesIds.add(item.SeriesId);
    this.schedule();
    this.reports.add(report);
    if (sync) this.downloadSync.set(item.Id, sync);
    const ids = new Set([item.Id]);
    this.client.setQueriesData<BaseItemDto>(
      {
        predicate: (query) => isItemMetadataKey(query.queryKey, ids),
      },
      (cached) =>
        cached
          ? {
              ...cached,
              UserData: {
                ...cached.UserData,
                PlaybackPositionTicks: positionTicks,
              },
            }
          : cached,
    );
  }

  private schedule(delay = 800) {
    if (this.held || this.draining) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush().catch((error) => {
        console.error("Playback refresh failed", error);
      });
    }, delay);
  }

  async flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.held || this.draining) return;
    if (
      !this.progression &&
      !this.library &&
      !this.itemIds.size &&
      !this.reports.size &&
      !this.downloadSync.size
    )
      return;
    this.draining = true;
    try {
      // Reporting starts at stop; download reconciliation starts after the
      // transition. Both transports have deadlines and neither blocks pop.
      const reports = [...this.reports];
      this.reports.clear();
      await Promise.allSettled(reports);
      if (this.held) return;
      // Read the server after its stop report, avoiding reconciliation against
      // a resume position that the report is still changing.
      const syncs = [...this.downloadSync.values()];
      this.downloadSync.clear();
      await Promise.allSettled(
        syncs.map(async (sync) => {
          await sync();
        }),
      );
      if (this.held) return;
      const progression = this.progression;
      const library = this.library;
      const ids = this.itemIds;
      const series = this.seriesIds;
      this.progression = false;
      this.library = false;
      this.itemIds = new Set();
      this.seriesIds = new Set();
      const unknownSeries = this.unknownSeries;
      this.unknownSeries = false;
      // Home's JustWatch cards carry watched marks too
      if (progression) clearJustWatchItems();
      if (!onlineManager.isOnline()) return;
      await this.client.invalidateQueries(
        {
          predicate: (query) => {
            const key = query.queryKey;
            return (
              (library && LIBRARY_ROOTS.has(String(key[0]))) ||
              (progression &&
                PROGRESSION_QUERY_KEYS.some((prefix) =>
                  prefix.every((part, index) => key[index] === part),
                )) ||
              isItemMetadataKey(key, ids) ||
              (SERIES_ROOTS.has(String(key[0])) &&
                typeof key[1] === "string" &&
                (unknownSeries || series.has(key[1])))
            );
          },
        },
        { cancelRefetch: false },
      );
    } finally {
      this.draining = false;
      // Events received during an in-flight refresh need a trailing refresh;
      // do not lose another client's update to cancelRefetch:false.
      if (
        this.progression ||
        this.library ||
        this.itemIds.size ||
        this.reports.size ||
        this.downloadSync.size
      )
        this.schedule();
    }
  }
}

const queues = new WeakMap<QueryClient, PlaybackRefreshQueue>();
export function playbackRefreshQueue(client: QueryClient) {
  let queue = queues.get(client);
  if (!queue) {
    queue = new PlaybackRefreshQueue(client);
    queues.set(client, queue);
  }
  return queue;
}
