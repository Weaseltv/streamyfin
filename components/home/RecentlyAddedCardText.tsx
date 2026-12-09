import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type React from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "@/components/common/Text";
import {
  ItemCardText,
  ShowCardDetail,
  seasonNumberLabel,
} from "@/components/ItemCardText";
import { useNewEpisodeCount } from "@/hooks/useNewEpisodeCount";
import {
  hasNewEpisodeCount,
  recentlyAddedCardDetail,
  showCardTitle,
} from "@/utils/jellyfin/showCards";

type Props = { item: BaseItemDto };

/**
 * Caption for a Recently Added card, as on the Android TV app:
 * - Episode: "Blue Mountain State / S3:E10 · One Week" (unchanged).
 * - Season: "Mia and Me / Season 4 · 26 New".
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
  const detail = recentlyAddedCardDetail(item, newCount, {
    newEpisodes: (count) => t("home.new_episodes", { count }),
    seasonNumber: seasonNumberLabel,
  });
  return (
    <View className='mt-1.5 flex flex-col'>
      <Text variant='cardTitle' numberOfLines={2} ellipsizeMode='tail'>
        {showCardTitle(item)}
      </Text>
      {/* Holds its line while a show's count loads, so the row keeps its height */}
      <ShowCardDetail text={detail || " "} />
    </View>
  );
};
