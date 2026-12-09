import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type React from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "@/components/common/Text";
import { ItemCardText } from "@/components/ItemCardText";
import { useNewEpisodeCount } from "@/hooks/useNewEpisodeCount";
import {
  hasNewEpisodeCount,
  recentlyAddedCardDetail,
  recentlyAddedCardTitle,
} from "@/utils/jellyfin/recentlyAdded";

type Props = { item: BaseItemDto };

/**
 * Caption for a Recently Added card, as on the Android TV app:
 * - Episode: "Blue Mountain State / S3:E10 · One Week" (unchanged).
 * - Season: "Mia and Me / S4 · 26 New".
 * - Series: "Black Gold / 32 New".
 * Movies keep their usual caption.
 */
export const RecentlyAddedCardText: React.FC<Props> = ({ item }) =>
  hasNewEpisodeCount(item) ? (
    <NewEpisodesCardText item={item} />
  ) : (
    <ItemCardText item={item} />
  );

const NewEpisodesCardText: React.FC<Props> = ({ item }) => {
  const { t } = useTranslation();
  const newCount = useNewEpisodeCount(item);
  const detail = recentlyAddedCardDetail(item, newCount, (count) =>
    t("home.new_episodes", { count }),
  );
  return (
    <View className='mt-1.5 flex flex-col'>
      <Text variant='cardTitle' numberOfLines={2} ellipsizeMode='tail'>
        {recentlyAddedCardTitle(item)}
      </Text>
      {/* Holds its line while a show's count loads, so the row keeps its height */}
      <Text variant='meta' muted numberOfLines={1}>
        {detail || " "}
      </Text>
    </View>
  );
};
