import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import {
  buildJellyfinImageUrl,
  ImageWidths,
  POSTER_QUALITY,
} from "@/utils/imageSizes";

/**
 * Retrieves the primary image URL for an item's parent.
 */
export const getPrimaryParentImageUrl = ({
  api,
  item,
  quality = POSTER_QUALITY,
  width,
  fillWidth,
  fillHeight,
}: {
  api?: Api | null;
  item?: BaseItemDto | null;
  quality?: number | null;
  width?: number | null;
  fillWidth?: number | null;
  fillHeight?: number | null;
}): string | null => {
  if (!item || !api?.basePath) {
    return null;
  }

  const parentId = item.ParentPrimaryImageItemId || item.ParentId;
  if (!parentId) {
    return null;
  }

  const resolvedQuality = quality ?? POSTER_QUALITY;
  const hasExplicitFill =
    (fillWidth != null && fillWidth > 0) ||
    (fillHeight != null && fillHeight > 0);
  const resolvedWidth = hasExplicitFill
    ? width
    : (width ?? ImageWidths.posterCanonical);

  return buildJellyfinImageUrl({
    basePath: api.basePath,
    itemId: parentId,
    imageType: "Primary",
    quality: resolvedQuality,
    tag: item.ParentPrimaryImageTag,
    width: resolvedWidth,
    fillWidth,
    fillHeight,
  });
};
