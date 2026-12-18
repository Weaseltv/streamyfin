import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { memo, useMemo } from "react";
import { View, type ViewProps } from "react-native";
import { PosterFrame } from "@/components/posters/PosterFrame";
import { Sizes } from "@/constants/neon";
import { ImageWidths, POSTER_QUALITY } from "@/utils/imageSizes";
import { showPosterFor } from "@/utils/jellyfin/showCards";
import { ItemImage } from "../common/ItemImage";

interface Props extends ViewProps {
  item: BaseItemDto;
  showProgress?: boolean;
  /** Card width; posters keep 10:15 and other items stay square. */
  width?: number;
  /** Badge override; grids inside a typed library pass `null`. */
  badge?: string | null;
}

const IMAGE_STYLE = { width: "100%", height: "100%" } as const;

/**
 * Grid card: a 10:15 poster (or a square tile) in the shared PosterFrame.
 * Seasons use their own poster, else their show's, and episodes their show's,
 * as on the TV, so they line up with the movies and shows around them.
 */
export const ItemPoster = memo<Props>(function ItemPoster({
  item,
  showProgress = true,
  width = Sizes.poster.w,
  badge,
  ...props
}) {
  const isPoster =
    item.Type === "Movie" ||
    item.Type === "Series" ||
    item.Type === "BoxSet" ||
    item.Type === "Season" ||
    item.Type === "Episode";
  const height = isPoster ? Math.round((width * 15) / 10) : width;
  const showPoster = useMemo(() => showPosterFor(item), [item]);
  const imageItem = useMemo<BaseItemDto>(
    () =>
      showPoster?.tag
        ? {
            Id: showPoster.seriesId,
            Type: "Series",
            ImageTags: { Primary: showPoster.tag },
            ImageBlurHashes: item.ImageBlurHashes,
          }
        : item,
    [item, showPoster],
  );

  return (
    <View {...props}>
      <PosterFrame
        item={item}
        width={width}
        height={height}
        badge={badge}
        progress={showProgress}
        watched={isPoster}
      >
        <ItemImage
          style={IMAGE_STYLE}
          item={imageItem}
          width={ImageWidths.posterCanonical}
          quality={POSTER_QUALITY}
        />
      </PosterFrame>
    </View>
  );
});
