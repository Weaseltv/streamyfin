import { Ionicons } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { useAtomValue } from "jotai";
import { memo, useMemo } from "react";
import { Platform, View } from "react-native";
import { Image } from "@/components/common/ServerImage";
import { PosterFrame } from "@/components/posters/PosterFrame";
import { NeonBoard, typeLabel } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { apiAtom } from "@/providers/JellyfinProvider";
import { episodeThumbUrl } from "@/utils/getItemImage";
import {
  buildJellyfinImageUrl,
  ImageWidths,
  POSTER_QUALITY,
} from "@/utils/imageSizes";
import { showPosterFor } from "@/utils/jellyfin/showCards";

type ContinueWatchingPosterProps = {
  item: BaseItemDto;
  useEpisodePoster?: boolean;
  /** `normal` 176×99 rails; `small` 150×84 search / watchlist; `tiny` 96×54 next-up. */
  size?: "small" | "normal" | "tiny";
  showPlayButton?: boolean;
  /** Override the badge ("NEXT UP" on the next-up rail). */
  badge?: string | null;
  badgeColor?: string;
};

const IMAGE_STYLE = { width: "100%", height: "100%" } as const;
const DEFAULT_TRANSITION = Platform.isTV ? undefined : 0;
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;

/** 16:9 thumb with a 1pt border, type badge top-left, progress at the bottom. */
const ContinueWatchingPoster = memo<ContinueWatchingPosterProps>(
  function ContinueWatchingPoster({
    item,
    useEpisodePoster = false,
    size = "normal",
    showPlayButton = false,
    badge,
    badgeColor,
  }) {
    const api = useAtomValue(apiAtom);

    /**
     * Get horizontal poster for movie and episode, with failover to primary.
     * Uses canonical width/quality + immutable `tag=` parameters shared across
     * EpisodeRow and portrait posters.
     */
    const url = useMemo(() => {
      if (!api?.basePath) {
        return null;
      }
      if (item.Type === "Episode" && useEpisodePoster) {
        return episodeThumbUrl(api, item);
      }
      if (item.Type === "Episode") {
        // Matched pair: the parent that owns the Thumb (ParentThumbItemId), not the
        // backdrop owner — otherwise the Thumb tag is requested on the wrong item → black.
        if (item.ParentThumbItemId && item.ParentThumbImageTag) {
          return buildJellyfinImageUrl({
            basePath: api.basePath,
            itemId: item.ParentThumbItemId,
            imageType: "Thumb",
            quality: POSTER_QUALITY,
            tag: item.ParentThumbImageTag,
            width: ImageWidths.thumb,
          });
        }

        return episodeThumbUrl(api, item);
      }
      if (item.ImageTags?.Thumb && item.Id) {
        return buildJellyfinImageUrl({
          basePath: api.basePath,
          itemId: item.Id,
          imageType: "Thumb",
          quality: POSTER_QUALITY,
          tag: item.ImageTags.Thumb,
          width: ImageWidths.thumb,
        });
      }
      // A season with no picture of its own draws its show's poster
      const showPoster = item.Type === "Season" ? showPosterFor(item) : null;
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

      if (!item.Id) return null;
      return buildJellyfinImageUrl({
        basePath: api.basePath,
        itemId: item.Id,
        imageType: "Primary",
        quality: POSTER_QUALITY,
        tag: item.ImageTags?.Primary,
        width: ImageWidths.posterCanonical,
      });
      // useEpisodePoster in deps so flipping the prop re-computes the URL live.
    }, [api, item, useEpisodePoster]);

    const source = useMemo(() => (url ? { uri: url } : null), [url]);

    const box =
      size === "small"
        ? Sizes.thumbSmall
        : size === "tiny"
          ? Sizes.thumbNextUp
          : Sizes.thumb;

    // An episode on a rail reads as its show.
    const label =
      badge !== undefined
        ? badge
        : item.Type === "Episode"
          ? "SHOW"
          : typeLabel(item);

    return (
      <PosterFrame
        item={item}
        width={box.w}
        height={box.h}
        badge={size === "tiny" ? null : label}
        badgeColor={badgeColor}
        watched={size !== "tiny"}
      >
        {source ? (
          <Image
            recyclingKey={item.Id}
            id={item.Id}
            source={source}
            cachePolicy='memory-disk'
            decodeFormat={ANDROID_DECODE_FORMAT}
            transition={DEFAULT_TRANSITION}
            contentFit='cover'
            style={IMAGE_STYLE}
          />
        ) : null}
        {showPlayButton && (
          <View className='absolute inset-0 flex items-center justify-center'>
            <Ionicons name='play' size={28} color={NeonBoard.text} />
          </View>
        )}
      </PosterFrame>
    );
  },
);

export default ContinueWatchingPoster;
