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
  POSTER_QUALITY,
} from "@/utils/imageSizes";
import { getPrimaryImageUrl } from "@/utils/jellyfin/image/getPrimaryImageUrl";
import { showPosterFor } from "@/utils/jellyfin/showCards";

type SeriesPosterProps = {
  item: BaseItemDto;
  showProgress?: boolean;
  size?: "normal" | "small";
  badge?: string | null;
  /** False hides a show's unwatched-episode count (Recently Added). */
  unplayedCount?: boolean;
};

const IMAGE_STYLE = { height: "100%", width: "100%" } as const;
const DEFAULT_TRANSITION = Platform.isTV ? undefined : 0;
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;

/** 110×160 series poster in yellow: badge, unplayed count or played square. */
const SeriesPoster = memo<SeriesPosterProps>(function SeriesPoster({
  item,
  showProgress = false,
  size = "normal",
  badge,
  unplayedCount,
}) {
  const api = useAtomValue(apiAtom);

  // An episode draws its show's poster; so does a season without its own
  const showPoster = useMemo(() => showPosterFor(item), [item]);

  const url = useMemo(() => {
    if (!api?.basePath) return null;
    if (showPoster) {
      return buildJellyfinImageUrl({
        basePath: api.basePath,
        itemId: showPoster.seriesId,
        imageType: "Primary",
        quality: POSTER_QUALITY,
        tag: showPoster.tag,
        width: ImageWidths.posterCanonical,
      });
    }
    return getPrimaryImageUrl({
      api,
      item,
      width: ImageWidths.posterCanonical,
      quality: POSTER_QUALITY,
    });
  }, [api, item, showPoster]);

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
      width={box.w}
      height={box.h}
      badge={badge}
      progress={showProgress}
      unplayedCount={unplayedCount}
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

export default SeriesPoster;
