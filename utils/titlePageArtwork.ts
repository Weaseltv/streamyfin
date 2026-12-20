import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import * as ReactNative from "react-native";
import { episodeThumbUrl, getItemImage } from "@/utils/getItemImage";
import {
  BACKDROP_QUALITY,
  ImageWidths,
  POSTER_QUALITY,
} from "@/utils/imageSizes";
import { getBackdropUrl } from "@/utils/jellyfin/image/getBackdropUrl";

export { episodeThumbUrl };

/**
 * Canonical backdrop width shared across HeroBand, tap prefetch, and detail
 * page headers so Android phones fetch 768px everywhere (100% URL parity).
 */
export const TITLE_BACKDROP_WIDTH =
  ReactNative.Platform?.OS === "android" && !ReactNative.Platform?.isTV
    ? 768
    : 1000;

/**
 * The artwork at the top of a title page, described in one place. The pages
 * draw from these and the tap on a card starts downloading from these, so
 * both ask the server for the very same address and the page finds its
 * artwork already on the way (or already there).
 */

/** Movie and episode pages: the picture behind the title. */
export const titleHeaderArt = (item: Pick<BaseItemDto, "Type">) =>
  ({
    variant: item.Type === "Movie" ? "Backdrop" : "Primary",
    quality: BACKDROP_QUALITY,
    width: TITLE_BACKDROP_WIDTH,
  }) as const;

/**
 * Movie pages: the 108 pt poster beside the title.
 * Aligned onto the canonical mobile portrait poster size/quality so tapping
 * any Movie card hits RAM cache in 0ms without an extra prefetch.
 */
export const titlePosterArt = () =>
  ({
    variant: "Primary",
    quality: POSTER_QUALITY,
    width: ImageWidths.posterCanonical,
  }) as const;

/** Show pages: the backdrop's address. */
export const seriesBackdropUrl = (
  api: Api | null | undefined,
  item: BaseItemDto | null | undefined,
) =>
  getBackdropUrl({
    api,
    item,
    quality: BACKDROP_QUALITY,
    width: TITLE_BACKDROP_WIDTH,
  });

/**
 * The addresses the page opened by tapping `item`'s card will request for its
 * top artwork. Only those the card can name exactly: the address carries the
 * image's tag, so a card without the tag is skipped rather than guessed at
 * (a guess would download a picture the page never shows). A season's card
 * opens its show, whose artwork the season does not carry.
 *
 * Movie posters are omitted because `titlePosterArt()` shares the exact
 * canonical URL already painted by the tapped card into `memory-disk` cache.
 */
export function titlePageArtworkUris(api: Api, item: BaseItemDto): string[] {
  const uris: (string | null | undefined)[] = [];
  if (item.Type === "Series") {
    if (item.BackdropImageTags?.[0]) uris.push(seriesBackdropUrl(api, item));
  } else if (item.Type === "Movie") {
    if (item.BackdropImageTags?.[0])
      uris.push(getItemImage({ item, api, ...titleHeaderArt(item) })?.uri);
  } else if (item.Type === "Episode") {
    if (item.ImageTags?.Primary)
      uris.push(getItemImage({ item, api, ...titleHeaderArt(item) })?.uri);
  }
  return uris.filter((uri): uri is string => !!uri);
}
