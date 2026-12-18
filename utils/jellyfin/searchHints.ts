import type {
  BaseItemDto,
  SearchHint,
} from "@jellyfin/sdk/lib/generated-client/models";

export type MediaHintSection = "Movie" | "Series" | "Episode" | "BoxSet";
export type SearchHintSection = MediaHintSection | "Person";

export type PartitionedMediaHints = Record<MediaHintSection, BaseItemDto[]>;
export type PartitionedSearchHints = Record<SearchHintSection, BaseItemDto[]>;

type SearchHintDto = BaseItemDto & {
  PrimaryImageTag?: string;
};

function normalizeId(id: string): string {
  return id.replace(/-/g, "").toLowerCase();
}

function isSameItemId(
  otherId: string | null | undefined,
  itemId: string | undefined,
): boolean {
  if (!otherId) return true;
  if (!itemId) return false;
  return normalizeId(otherId) === normalizeId(itemId);
}

/**
 * Maps a lightweight Jellyfin `/Search/Hints` entry into a `BaseItemDto` shape
 * consumable by posters, `ItemCardText`, `PersonAvatar`, `holdTappedCard`, and
 * `titlePageArtworkUris` without triggering untagged image 404s.
 */
export function searchHintToBaseItemDto(hint: SearchHint): BaseItemDto {
  const id = hint.Id ?? hint.ItemId;
  const dto: SearchHintDto = {};

  if (id !== undefined) dto.Id = id;
  if (hint.Name !== undefined) dto.Name = hint.Name;
  if (hint.Type !== undefined) dto.Type = hint.Type;
  if (hint.MediaType !== undefined) dto.MediaType = hint.MediaType;
  if (hint.ProductionYear !== undefined)
    dto.ProductionYear = hint.ProductionYear;
  if (hint.RunTimeTicks !== undefined) dto.RunTimeTicks = hint.RunTimeTicks;
  if (hint.IndexNumber !== undefined) dto.IndexNumber = hint.IndexNumber;
  if (hint.ParentIndexNumber !== undefined)
    dto.ParentIndexNumber = hint.ParentIndexNumber;
  if (hint.Series != null) dto.SeriesName = hint.Series;
  if (hint.PrimaryImageAspectRatio !== undefined) {
    dto.PrimaryImageAspectRatio = hint.PrimaryImageAspectRatio;
  }

  const imageTags: Record<string, string> = {};
  if (hint.PrimaryImageTag) {
    imageTags.Primary = hint.PrimaryImageTag;
    if (hint.Type === "Person") {
      dto.PrimaryImageTag = hint.PrimaryImageTag;
    }
  }

  if (hint.ThumbImageTag) {
    if (isSameItemId(hint.ThumbImageItemId, id)) {
      imageTags.Thumb = hint.ThumbImageTag;
    } else if (hint.ThumbImageItemId) {
      dto.ParentThumbItemId = hint.ThumbImageItemId;
      dto.ParentThumbImageTag = hint.ThumbImageTag;
    }
  }

  if (Object.keys(imageTags).length > 0) {
    dto.ImageTags = imageTags;
  }

  if (hint.BackdropImageTag) {
    if (isSameItemId(hint.BackdropImageItemId, id)) {
      dto.BackdropImageTags = [hint.BackdropImageTag];
    } else if (hint.BackdropImageItemId) {
      dto.ParentBackdropItemId = hint.BackdropImageItemId;
      dto.ParentBackdropImageTags = [hint.BackdropImageTag];
    }
  }

  return dto;
}

function isMediaHintSection(type: unknown): type is MediaHintSection {
  return (
    type === "Movie" ||
    type === "Series" ||
    type === "Episode" ||
    type === "BoxSet"
  );
}

/**
 * Partitions `/Search/Hints` results into Movie, Series, Episode, and BoxSet
 * buckets, preserving server order and capping each bucket independently.
 */
export function partitionMediaHints(
  hints: readonly SearchHint[],
  limitPerType = 10,
): PartitionedMediaHints {
  const result: PartitionedMediaHints = {
    Movie: [],
    Series: [],
    Episode: [],
    BoxSet: [],
  };

  if (limitPerType <= 0 || hints.length === 0) {
    return result;
  }

  const seen: Record<MediaHintSection, Set<string>> = {
    Movie: new Set(),
    Series: new Set(),
    Episode: new Set(),
    BoxSet: new Set(),
  };

  for (const hint of hints) {
    if (!isMediaHintSection(hint.Type)) continue;
    const id = hint.Id ?? hint.ItemId;
    if (!id) continue;

    const bucket = result[hint.Type];
    if (bucket.length >= limitPerType) continue;

    const norm = normalizeId(id);
    if (seen[hint.Type].has(norm)) continue;
    seen[hint.Type].add(norm);

    bucket.push(searchHintToBaseItemDto(hint));
  }

  return result;
}

/**
 * Partitions a single combined `/Search/Hints` response (`includeMedia: true`,
 * `includePeople: includePeople`) into Movie, Series, Episode, BoxSet, and
 * Person buckets so Jellyfin executes one SQLite scan instead of two contending
 * scans.
 */
export function partitionSearchHints(
  hints: readonly SearchHint[],
  limitPerType = 10,
  includePeople = true,
): PartitionedSearchHints {
  const result: PartitionedSearchHints = {
    Movie: [],
    Series: [],
    Episode: [],
    BoxSet: [],
    Person: [],
  };

  if (limitPerType <= 0 || hints.length === 0) {
    return result;
  }

  const seen: Record<SearchHintSection, Set<string>> = {
    Movie: new Set(),
    Series: new Set(),
    Episode: new Set(),
    BoxSet: new Set(),
    Person: new Set(),
  };

  for (const hint of hints) {
    const section: SearchHintSection | null = isMediaHintSection(hint.Type)
      ? hint.Type
      : includePeople && hint.Type === "Person"
        ? "Person"
        : null;
    if (!section) continue;

    const id = hint.Id ?? hint.ItemId;
    if (!id) continue;

    const bucket = result[section];
    if (bucket.length >= limitPerType) continue;

    const norm = normalizeId(id);
    if (seen[section].has(norm)) continue;
    seen[section].add(norm);

    bucket.push(searchHintToBaseItemDto(hint));
  }

  return result;
}
