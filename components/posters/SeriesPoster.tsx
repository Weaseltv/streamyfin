import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { useAtom } from "jotai";
import { useMemo } from "react";
import { Image } from "@/components/common/ServerImage";
import { PosterFrame } from "@/components/posters/PosterFrame";
import { Sizes } from "@/constants/neon";
import { apiAtom } from "@/providers/JellyfinProvider";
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

/** 110×160 series poster in yellow: badge, unplayed count or played square. */
const SeriesPoster: React.FC<SeriesPosterProps> = ({
  item,
  showProgress = false,
  size = "normal",
  badge,
  unplayedCount,
}) => {
  const [api] = useAtom(apiAtom);

  // An episode draws its show's poster; so does a season without its own
  const showPoster = useMemo(() => showPosterFor(item), [item]);

  const url = useMemo(() => {
    if (showPoster) {
      return `${api?.basePath}/Items/${showPoster.seriesId}/Images/Primary?fillHeight=389&quality=80${showPoster.tag ? `&tag=${showPoster.tag}` : ""}`;
    }
    return getPrimaryImageUrl({
      api,
      item,
      width: 300,
    });
  }, [api, item, showPoster]);

  const blurhash = useMemo(() => {
    const key = (showPoster?.tag ?? item.ImageTags?.Primary) as string;
    return item.ImageBlurHashes?.Primary?.[key];
  }, [item, showPoster]);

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
        placeholder={{ blurhash }}
        recyclingKey={item.Id}
        id={item.Id}
        source={url ? { uri: url } : null}
        cachePolicy={"memory-disk"}
        contentFit='cover'
        style={{ height: "100%", width: "100%" }}
      />
    </PosterFrame>
  );
};

export default SeriesPoster;
