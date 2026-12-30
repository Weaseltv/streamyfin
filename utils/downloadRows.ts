import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type { DownloadedItem } from "@/providers/Downloads/types";

export type DownloadRow =
  | { kind: "heading"; key: string; section: "movies" | "other"; count: number }
  | { kind: "item"; key: string; item: BaseItemDto; sizeBytes: number }
  | { kind: "series"; key: string; items: BaseItemDto[] }
  | { kind: "episode"; key: string; item: BaseItemDto; sizeBytes: number };

/** Season, then episode order for a series' downloaded episodes. */
export const sortEpisodes = (items: BaseItemDto[]) =>
  [...items].sort(
    (a, b) =>
      (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0) ||
      (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0),
  );

/**
 * Single pass over completed downloads: partition into movies / series /
 * other, accumulate total on-disk bytes for the header tally, and attach
 * per-item `sizeBytes` to each row so MovieCard skips redundant lookups.
 */
export function buildDownloadRows(downloadedFiles: DownloadedItem[]): {
  rows: DownloadRow[];
  otherMedia: DownloadedItem[];
  totalBytes: number;
} {
  const movies: { item: BaseItemDto; sizeBytes: number }[] = [];
  const seriesMap = new Map<
    string,
    { items: BaseItemDto[]; sizes: Map<BaseItemDto, number> }
  >();
  const other: DownloadedItem[] = [];
  const otherSizes: number[] = [];
  let total = 0;

  for (const f of downloadedFiles) {
    const sizeBytes = (f.videoFileSize || 0) + (f.trickPlayData?.size || 0);
    total += sizeBytes;
    const type = f.item.Type;
    if (type === "Movie") {
      movies.push({ item: f.item, sizeBytes });
    } else if (type === "Episode") {
      // Different shows can share a name, and deleting from a header deletes
      // its whole group. Without a show ID, an episode stands on its own.
      const seriesKey = f.item.SeriesId ?? `episode-${f.item.Id}`;
      let group = seriesMap.get(seriesKey);
      if (!group) {
        group = { items: [], sizes: new Map() };
        seriesMap.set(seriesKey, group);
      }
      group.items.push(f.item);
      group.sizes.set(f.item, sizeBytes);
    } else {
      other.push(f);
      otherSizes.push(sizeBytes);
    }
  }

  const out: DownloadRow[] = [];
  if (movies.length > 0) {
    out.push({
      kind: "heading",
      key: "h-movies",
      section: "movies",
      count: movies.length,
    });
    for (const m of movies) {
      out.push({
        kind: "item",
        key: `m-${m.item.Id}`,
        item: m.item,
        sizeBytes: m.sizeBytes,
      });
    }
  }
  for (const [seriesKey, group] of seriesMap) {
    out.push({ kind: "series", key: `s-${seriesKey}`, items: group.items });
    for (const ep of sortEpisodes(group.items)) {
      out.push({
        kind: "episode",
        key: `e-${ep.Id}`,
        item: ep,
        sizeBytes: group.sizes.get(ep) ?? 0,
      });
    }
  }
  if (other.length > 0) {
    out.push({
      kind: "heading",
      key: "h-other",
      section: "other",
      count: other.length,
    });
    for (let i = 0; i < other.length; i++) {
      const o = other[i];
      out.push({
        kind: "item",
        key: `o-${o.item.Id}`,
        item: o.item,
        sizeBytes: otherSizes[i],
      });
    }
  }

  return { rows: out, otherMedia: other, totalBytes: total };
}
