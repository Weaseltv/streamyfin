import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type { ImageSource } from "expo-image";
import { getJellyfinHeadersForUrl } from "@/utils/customHeaders";
import {
  buildJellyfinImageUrl,
  ImageWidths,
  POSTER_QUALITY,
} from "@/utils/imageSizes";

interface Props {
  item: BaseItemDto;
  api: Api;
  quality?: number;
  width?: number;
  fillWidth?: number;
  fillHeight?: number;
  variant?:
    | "Primary"
    | "Backdrop"
    | "ParentBackdrop"
    | "ParentLogo"
    | "Logo"
    | "AlbumPrimary"
    | "SeriesPrimary"
    | "Screenshot"
    | "Thumb";
}

export const getItemImage = ({
  item,
  api,
  variant = "Primary",
  quality = 90,
  width,
  fillWidth,
  fillHeight,
}: Props) => {
  if (!api?.basePath) return null;

  const hasExplicitFill =
    (fillWidth != null && fillWidth > 0) ||
    (fillHeight != null && fillHeight > 0);
  const resolvedWidth = hasExplicitFill ? width : (width ?? 1000);

  let tag: string | null | undefined;
  let blurhash: string | null | undefined;
  let src: ImageSource | null = null;

  switch (variant) {
    case "Backdrop":
      if (item.Type === "Episode") {
        tag = item.ParentBackdropImageTags?.[0];
        if (!tag || !item.ParentBackdropItemId) break;
        blurhash = item.ImageBlurHashes?.Backdrop?.[tag];
        src = {
          uri: buildJellyfinImageUrl({
            basePath: api.basePath,
            itemId: item.ParentBackdropItemId,
            imageType: "Backdrop/0",
            quality,
            tag,
            width: resolvedWidth,
            fillWidth,
            fillHeight,
          }),
          blurhash,
        };
        break;
      }

      tag = item.BackdropImageTags?.[0];
      if (!tag || !item.Id) break;
      blurhash = item.ImageBlurHashes?.Backdrop?.[tag];
      src = {
        uri: buildJellyfinImageUrl({
          basePath: api.basePath,
          itemId: item.Id,
          imageType: "Backdrop/0",
          quality,
          tag,
          width: resolvedWidth,
          fillWidth,
          fillHeight,
        }),
        blurhash,
      };
      break;
    case "Primary":
      tag = item.ImageTags?.Primary;
      if (!tag || !item.Id) break;
      blurhash = item.ImageBlurHashes?.Primary?.[tag];

      src = {
        uri: buildJellyfinImageUrl({
          basePath: api.basePath,
          itemId: item.Id,
          imageType: "Primary",
          quality,
          tag,
          width: resolvedWidth,
          fillWidth,
          fillHeight,
        }),
        blurhash,
      };
      break;
    case "Thumb":
      tag = item.ImageTags?.Thumb;
      if (!tag || !item.Id) break;
      blurhash = item.ImageBlurHashes?.Thumb?.[tag];

      src = {
        uri: buildJellyfinImageUrl({
          basePath: api.basePath,
          itemId: item.Id,
          imageType: "Thumb",
          quality,
          tag,
          width: resolvedWidth,
          fillWidth,
          fillHeight,
        }),
        blurhash,
      };
      break;
    default:
      tag = item.ImageTags?.Primary;
      if (!tag || !item.Id) break;
      blurhash = item.ImageBlurHashes?.Primary?.[tag];

      src = {
        uri: buildJellyfinImageUrl({
          basePath: api.basePath,
          itemId: item.Id,
          imageType: "Primary",
          quality,
          tag,
          width: resolvedWidth,
          fillWidth,
          fillHeight,
        }),
        blurhash,
      };
      break;
  }

  if (!src?.uri) return null;

  // The consumers pass this straight to expo-image or download it, so the
  // proxy auth headers have to travel with the source rather than be added by
  // the <Image> wrapper.
  const headers = getJellyfinHeadersForUrl(src.uri, api.basePath);
  return headers ? { ...src, headers } : src;
};

/**
 * Canonical episode still thumbnail URL shared across `EpisodeRow` and
 * `ContinueWatchingPoster` so Series → Episode strips reuse the exact same
 * immutable `tag=`-backed cache entry.
 *
 * Falls back through matched owner/tag pairs (episode Thumb -> parent Thumb ->
 * parent Backdrop -> series Primary -> parent Primary) when the episode itself
 * has no Primary tag, returning `null` rather than firing an untagged 404.
 */
export function episodeThumbUrl(
  api: Api | null | undefined,
  episode: BaseItemDto | null | undefined,
  options?: { width?: number; quality?: number },
): string | null {
  if (!api?.basePath || !episode) return null;

  const width = options?.width ?? ImageWidths.episodeThumb;
  const quality = options?.quality ?? POSTER_QUALITY;

  if (episode.Id && episode.ImageTags?.Primary) {
    return buildJellyfinImageUrl({
      basePath: api.basePath,
      itemId: episode.Id,
      imageType: "Primary",
      quality,
      tag: episode.ImageTags.Primary,
      width,
    });
  }

  if (episode.Id && episode.ImageTags?.Thumb) {
    return buildJellyfinImageUrl({
      basePath: api.basePath,
      itemId: episode.Id,
      imageType: "Thumb",
      quality,
      tag: episode.ImageTags.Thumb,
      width,
    });
  }

  if (episode.ParentThumbItemId && episode.ParentThumbImageTag) {
    return buildJellyfinImageUrl({
      basePath: api.basePath,
      itemId: episode.ParentThumbItemId,
      imageType: "Thumb",
      quality,
      tag: episode.ParentThumbImageTag,
      width,
    });
  }

  const parentBackdropTag = episode.ParentBackdropImageTags?.[0];
  if (episode.ParentBackdropItemId && parentBackdropTag) {
    return buildJellyfinImageUrl({
      basePath: api.basePath,
      itemId: episode.ParentBackdropItemId,
      imageType: "Backdrop/0",
      quality,
      tag: parentBackdropTag,
      width,
    });
  }

  if (episode.SeriesId && episode.SeriesPrimaryImageTag) {
    return buildJellyfinImageUrl({
      basePath: api.basePath,
      itemId: episode.SeriesId,
      imageType: "Primary",
      quality,
      tag: episode.SeriesPrimaryImageTag,
      width,
    });
  }

  const parentPrimaryId = episode.ParentPrimaryImageItemId || episode.ParentId;
  if (parentPrimaryId && episode.ParentPrimaryImageTag) {
    return buildJellyfinImageUrl({
      basePath: api.basePath,
      itemId: parentPrimaryId,
      imageType: "Primary",
      quality,
      tag: episode.ParentPrimaryImageTag,
      width,
    });
  }

  return null;
}
