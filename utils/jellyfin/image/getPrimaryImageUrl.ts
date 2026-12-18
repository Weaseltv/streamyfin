import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  BaseItemPerson,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  buildJellyfinImageUrl,
  ImageWidths,
  POSTER_QUALITY,
} from "@/utils/imageSizes";
import { isBaseItemDto } from "../jellyfin";

/**
 * Retrieves the primary image URL for a given item or person.
 *
 * Uses the canonical `?quality=...&tag=...&width=...` format so Home rails,
 * Library grids, Collections, Search, and Title detail pages share identical
 * cache keys. For `BaseItemPerson`, requires `PrimaryImageTag` (or a primary
 * tag on a slim `BaseItemDto`) and returns `null` when absent to prevent 404
 * storms and enable initials fallbacks.
 */
export const getPrimaryImageUrl = ({
  api,
  item,
  quality = POSTER_QUALITY,
  width,
  fillWidth,
  fillHeight,
}: {
  api?: Api | null;
  item?: BaseItemDto | BaseItemPerson | null;
  quality?: number | null;
  width?: number | null;
  fillWidth?: number | null;
  fillHeight?: number | null;
}): string | null => {
  if (!item || !api?.basePath || !item.Id) {
    return null;
  }

  const resolvedQuality = quality ?? POSTER_QUALITY;
  const hasExplicitFill =
    (fillWidth != null && fillWidth > 0) ||
    (fillHeight != null && fillHeight > 0);
  const resolvedWidth = hasExplicitFill
    ? width
    : (width ?? ImageWidths.posterCanonical);

  if (!isBaseItemDto(item)) {
    // BaseItemPerson carries PrimaryImageTag rather than ImageTags. Slim
    // BaseItemDto payloads may omit BackdropImageTags while still carrying
    // ImageTags.Primary, SeriesPrimaryImageTag, or ParentPrimaryImageTag.
    if (item.PrimaryImageTag) {
      return buildJellyfinImageUrl({
        basePath: api.basePath,
        itemId: item.Id,
        imageType: "Primary",
        quality: resolvedQuality,
        tag: item.PrimaryImageTag,
        width: resolvedWidth,
        fillWidth,
        fillHeight,
      });
    }

    const partialDto = item as Partial<BaseItemDto>;

    if (partialDto.ImageTags?.Primary) {
      return buildJellyfinImageUrl({
        basePath: api.basePath,
        itemId: item.Id,
        imageType: "Primary",
        quality: resolvedQuality,
        tag: partialDto.ImageTags.Primary,
        width: resolvedWidth,
        fillWidth,
        fillHeight,
      });
    }

    if (partialDto.SeriesPrimaryImageTag) {
      return buildJellyfinImageUrl({
        basePath: api.basePath,
        itemId: partialDto.SeriesId || item.Id,
        imageType: "Primary",
        quality: resolvedQuality,
        tag: partialDto.SeriesPrimaryImageTag,
        width: resolvedWidth,
        fillWidth,
        fillHeight,
      });
    }

    if (partialDto.ParentPrimaryImageTag) {
      return buildJellyfinImageUrl({
        basePath: api.basePath,
        itemId:
          partialDto.ParentPrimaryImageItemId || partialDto.ParentId || item.Id,
        imageType: "Primary",
        quality: resolvedQuality,
        tag: partialDto.ParentPrimaryImageTag,
        width: resolvedWidth,
        fillWidth,
        fillHeight,
      });
    }

    return null;
  }

  const primaryTag = item.ImageTags?.Primary;
  const backdropTag = item.BackdropImageTags?.[0];
  const parentBackdropTag = item.ParentBackdropImageTags?.[0];
  const tag = primaryTag || backdropTag || parentBackdropTag || undefined;

  return buildJellyfinImageUrl({
    basePath: api.basePath,
    itemId: item.Id,
    imageType: "Primary",
    quality: resolvedQuality,
    tag,
    width: resolvedWidth,
    fillWidth,
    fillHeight,
  });
};
