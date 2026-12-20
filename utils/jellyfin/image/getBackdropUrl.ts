import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { buildJellyfinImageUrl } from "@/utils/imageSizes";
import { getPrimaryImageUrl } from "./getPrimaryImageUrl";

/**
 * Retrieves the backdrop image URL for a given item, using the canonical
 * `?quality=...&tag=...&width=...` format shared with `getItemImage`.
 * Falls back to `getPrimaryImageUrl` for episodes or items without a backdrop.
 */
export const getBackdropUrl = ({
  api,
  item,
  quality,
  width,
  fillWidth,
  fillHeight,
}: {
  api?: Api | null;
  item?: BaseItemDto | null;
  quality?: number;
  width?: number;
  fillWidth?: number;
  fillHeight?: number;
}): string | null => {
  if (!api?.basePath || !item?.Id) {
    return null;
  }

  if (item.Type === "Episode") {
    return getPrimaryImageUrl({
      api,
      item,
      quality,
      width,
      fillWidth,
      fillHeight,
    });
  }

  const backdropImageTag = item.BackdropImageTags?.[0];
  if (backdropImageTag) {
    return buildJellyfinImageUrl({
      basePath: api.basePath,
      itemId: item.Id,
      imageType: "Backdrop/0",
      quality,
      tag: backdropImageTag,
      width,
      fillWidth,
      fillHeight,
    });
  }

  return getPrimaryImageUrl({
    api,
    item,
    quality,
    width,
    fillWidth,
    fillHeight,
  });
};
