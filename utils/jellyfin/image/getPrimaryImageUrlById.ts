import type { Api } from "@jellyfin/sdk";
import {
  buildJellyfinImageUrl,
  ImageWidths,
  POSTER_QUALITY,
} from "@/utils/imageSizes";

/**
 * Retrieves the primary image URL for a given item ID using the canonical
 * `?quality=...&tag=...&width=...` format. Accepts an optional `tag` so
 * callers holding `SeriesPrimaryImageTag` or `ParentPrimaryImageTag` receive
 * immutable server caching and share cache keys with poster cards.
 */
export const getPrimaryImageUrlById = ({
  api,
  id,
  quality = POSTER_QUALITY,
  width,
  tag,
  fillWidth,
  fillHeight,
}: {
  api?: Api | null;
  id?: string | null;
  quality?: number | null;
  width?: number | null;
  tag?: string | null;
  fillWidth?: number | null;
  fillHeight?: number | null;
}): string | null => {
  if (!id || !api?.basePath) {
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
    itemId: id,
    imageType: "Primary",
    quality: resolvedQuality,
    tag,
    width: resolvedWidth,
    fillWidth,
    fillHeight,
  });
};
