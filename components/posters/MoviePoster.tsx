import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { useAtomValue } from "jotai";
import { memo, useMemo } from "react";
import { Platform } from "react-native";
import { Image } from "@/components/common/ServerImage";
import { PosterFrame } from "@/components/posters/PosterFrame";
import { Sizes } from "@/constants/neon";
import { apiAtom } from "@/providers/JellyfinProvider";
import {
  buildJellyfinImageUrl,
  ImageWidths,
  imageWidthFor,
  POSTER_QUALITY,
} from "@/utils/imageSizes";
import { getPrimaryImageUrl } from "@/utils/jellyfin/image/getPrimaryImageUrl";
import { showPosterFor } from "@/utils/jellyfin/showCards";

type MoviePosterProps = {
  item: BaseItemDto;
  showProgress?: boolean;
  /** `small` is the 96×140 poster used by search and the watchlist. */
  size?: "normal" | "small";
  /** Hide the type badge (grids inside a typed library do not repeat it). */
  badge?: string | null;
  dimensions?: { w: number; h: number };
};

const IMAGE_STYLE = { width: "100%", height: "100%" } as const;
const DEFAULT_TRANSITION = Platform.isTV ? undefined : 0;
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;

/** 110×160 poster with a 1pt border, the type badge, played square and progress. */
const MoviePoster = memo<MoviePosterProps>(function MoviePoster({
  item,
  showProgress = true,
  size = "normal",
  badge,
  dimensions,
}) {
  const api = useAtomValue(apiAtom);

  // A season without its own poster (a Streamyfin media list may hold one)
  // draws its show's, like every other season card
  const showPoster = useMemo(
    () => (item.Type === "Season" ? showPosterFor(item) : null),
    [item],
  );

  const url = useMemo(() => {
    if (!api?.basePath) return null;
    const width =
      dimensions && dimensions.w > Sizes.poster.w
        ? imageWidthFor(dimensions.w)
        : ImageWidths.posterCanonical;
    if (showPoster) {
      return buildJellyfinImageUrl({
        basePath: api.basePath,
        itemId: showPoster.seriesId,
        imageType: "Primary",
        quality: POSTER_QUALITY,
        tag: showPoster.tag,
        width,
      });
    }
    return getPrimaryImageUrl({
      api,
      item,
      width,
      quality: POSTER_QUALITY,
    });
  }, [api, item, dimensions?.w, showPoster]);

  const blurhash = useMemo(() => {
    const key = showPoster?.tag ?? item.ImageTags?.Primary;
    return key ? item.ImageBlurHashes?.Primary?.[key] : undefined;
  }, [item, showPoster]);

  const source = useMemo(() => (url ? { uri: url } : null), [url]);
  const placeholder = useMemo(
    () => (blurhash ? { blurhash } : undefined),
    [blurhash],
  );

  const box = size === "small" ? Sizes.posterSmall : Sizes.poster;

  return (
    <PosterFrame
      item={item}
      width={dimensions?.w ?? box.w}
      height={dimensions?.h ?? box.h}
      indicatorScale={dimensions ? dimensions.w / box.w : 1}
      badge={badge}
      progress={showProgress}
    >
      <Image
        placeholder={placeholder}
        recyclingKey={item.Id}
        id={item.Id}
        source={source}
        cachePolicy='memory-disk'
        decodeFormat={ANDROID_DECODE_FORMAT}
        transition={DEFAULT_TRANSITION}
        contentFit='cover'
        style={IMAGE_STYLE}
      />
    </PosterFrame>
  );
});

export default MoviePoster;
