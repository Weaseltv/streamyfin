import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type React from "react";
import { View } from "react-native";
import { formatEpisodeNumber } from "@/utils/episodes";
import { seasonCardCaption } from "@/utils/jellyfin/showCards";
import { runtimeTicksToMinutes } from "@/utils/time";
import { Text } from "./common/Text";

type ItemCardProps = {
  item: BaseItemDto;
};

/**
 * Card caption, as on the TV: title Exo 2 600 on up to two lines, meta in
 * `mid` on one. A season reads as its show, "Mia and Me" over "S4", wherever
 * it is drawn; only the Recently Added row adds a New count
 * (`RecentlyAddedCardText`).
 */
export const ItemCardText: React.FC<ItemCardProps> = ({ item }) => {
  if (item.Type === "Season") {
    const { title, detail } = seasonCardCaption(item);
    return (
      <View className='mt-1.5 flex flex-col'>
        <Text variant='cardTitle' numberOfLines={2} ellipsizeMode='tail'>
          {title}
        </Text>
        <Text variant='meta' muted numberOfLines={1}>
          {detail}
        </Text>
      </View>
    );
  }
  const left =
    item.RunTimeTicks && item.UserData?.PlaybackPositionTicks
      ? `${runtimeTicksToMinutes(item.RunTimeTicks - item.UserData.PlaybackPositionTicks)} left`
      : null;
  return (
    <View className='mt-1.5 flex flex-col'>
      {item.Type === "Episode" ? (
        <>
          <Text variant='cardTitle' numberOfLines={2} ellipsizeMode='tail'>
            {item.SeriesName ?? item.Name}
          </Text>
          <Text variant='meta' muted numberOfLines={1}>
            {`${formatEpisodeNumber(item, { includeSeason: true })} · ${item.Name}`}
          </Text>
        </>
      ) : (
        <>
          <Text variant='cardTitle' numberOfLines={2} ellipsizeMode='tail'>
            {item.Name}
          </Text>
          <Text variant='meta' muted numberOfLines={1}>
            {[item.ProductionYear, left].filter(Boolean).join(" · ")}
          </Text>
        </>
      )}
    </View>
  );
};
