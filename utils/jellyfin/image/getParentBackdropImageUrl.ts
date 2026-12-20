import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { BACKDROP_QUALITY, buildJellyfinImageUrl } from "@/utils/imageSizes";

/**
 * Retrieves the parent backdrop image URL for a given item.
 */
export const getParentBackdropImageUrl = ({
  api,
  item,
  quality = BACKDROP_QUALITY,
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

  const parentId = item.ParentBackdropItemId;
  if (!parentId) {
    return null;
  }

  const resolvedQuality = quality ?? BACKDROP_QUALITY;
  const hasExplicitFill =
    (fillWidth != null && fillWidth > 0) ||
    (fillHeight != null && fillHeight > 0);
  const resolvedWidth = hasExplicitFill ? width : (width ?? 1000);

  return buildJellyfinImageUrl({
    basePath: api.basePath,
    itemId: parentId,
    imageType: "Backdrop/0",
    quality: resolvedQuality,
    tag: item.ParentBackdropImageTags?.[0],
    width: resolvedWidth,
    fillWidth,
    fillHeight,
  });
};
