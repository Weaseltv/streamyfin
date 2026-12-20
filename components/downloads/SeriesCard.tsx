import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type React from "react";
import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";
import { SectionHeader } from "@/components/common/SectionHeader";
import { MovieCard } from "@/components/downloads/MovieCard";
import { NeonBoard } from "@/constants/Colors";
import { countEpisodes } from "@/utils/episodes";

const _EPISODE_ROW = 44;

const PRESSED_STYLE = { opacity: 0.7 } as const;
const headerPressStyle = ({ pressed }: { pressed: boolean }) =>
  pressed ? PRESSED_STYLE : undefined;

/** A downloaded episode: the same row as a downloaded movie. */
export const EpisodeRow: React.FC<{
  item: BaseItemDto;
  onPress?: (item: BaseItemDto) => void;
  onLongPress?: (item: BaseItemDto) => void;
}> = memo(function EpisodeRow({ item, onPress, onLongPress }) {
  return <MovieCard item={item} onPress={onPress} onLongPress={onLongPress} />;
});

/** Season, then episode order for a series' downloaded episodes. */
export const sortEpisodes = (items: BaseItemDto[]) =>
  [...items].sort(
    (a, b) =>
      (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0) ||
      (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0),
  );

/**
 * A downloaded series' header: the name on a yellow rule with
 * "SERIES · n EPISODES" right. Tap opens the series, long press asks to
 * delete every episode. The Downloads screen renders it as its own list row,
 * with each EpisodeRow as a separate recyclable row beneath it.
 */
export const SeriesHeader: React.FC<{
  items: BaseItemDto[];
  onPress?: (items: BaseItemDto[]) => void;
  onLongPress?: (items: BaseItemDto[]) => void;
}> = memo(function SeriesHeader({ items, onPress, onLongPress }) {
  const { t } = useTranslation();

  const handlePress = useCallback(() => {
    onPress?.(items);
  }, [onPress, items]);

  const handleLongPress = useCallback(() => {
    onLongPress?.(items);
  }, [onLongPress, items]);

  return (
    <Pressable
      onPress={onPress ? handlePress : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      unstable_pressDelay={150}
      style={headerPressStyle}
    >
      <SectionHeader
        title={items[0]?.SeriesName ?? ""}
        accent={NeonBoard.show}
        count={`${t("home.downloads.series")} · ${t("player.episode_count", { count: countEpisodes(items) })}`}
        className='px-4'
        bleedRule
      />
    </Pressable>
  );
});

/** Header plus every episode, unvirtualized. Kept for small embedded uses. */
export const SeriesCard: React.FC<{
  items: BaseItemDto[];
  onSeriesPress?: (items: BaseItemDto[]) => void;
  onSeriesLongPress?: (items: BaseItemDto[]) => void;
  onItemPress?: (item: BaseItemDto) => void;
  onItemLongPress?: (item: BaseItemDto) => void;
}> = memo(function SeriesCard({
  items,
  onSeriesPress,
  onSeriesLongPress,
  onItemPress,
  onItemLongPress,
}) {
  const episodes = useMemo(() => sortEpisodes(items), [items]);
  return (
    <View>
      <SeriesHeader
        items={items}
        onPress={onSeriesPress}
        onLongPress={onSeriesLongPress}
      />
      {episodes.map((item) => (
        <EpisodeRow
          key={item.Id}
          item={item}
          onPress={onItemPress}
          onLongPress={onItemLongPress}
        />
      ))}
    </View>
  );
});
