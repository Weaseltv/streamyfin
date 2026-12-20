import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { t } from "i18next";
import type React from "react";
import { memo } from "react";
import { View } from "react-native";
import { formatEpisodeNumber } from "@/utils/episodes";
import { seasonCardCaption } from "@/utils/jellyfin/showCards";
import { runtimeTicksToMinutes } from "@/utils/time";
import { Text } from "./common/Text";

type ItemCardProps = {
  item: BaseItemDto;
};

/** "Season 4" on a season card, as on the Android TV app. */
export const seasonNumberLabel = (seasonNumber: number) =>
  t("jellyseerr.season_number", { season_number: seasonNumber });

/**
 * The line under a season or show card's title ("Season 4",
 * "Season 40 · 2 New", "32 New"): one line that shrinks a little rather than
 * cut off a long one.
 */
export const ShowCardDetail: React.FC<{ text: string }> = memo(
  function ShowCardDetail({ text }) {
    return (
      <Text
        variant='meta'
        muted
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
      >
        {text}
      </Text>
    );
  },
);

/**
 * Card caption, as on the TV: title Exo 2 600 on up to two lines, meta in
 * `mid` on one. A season reads as its show, "Mia and Me" over "Season 4",
 * wherever it is drawn; only the Recently Added row adds a New count
 * (`RecentlyAddedCardText`).
 */
export const ItemCardText: React.FC<ItemCardProps> = memo(
  function ItemCardText({ item }) {
    if (item.Type === "Season") {
      const { title, detail } = seasonCardCaption(item, seasonNumberLabel);
      return (
        <View className='mt-1.5 flex flex-col'>
          <Text variant='cardTitle' numberOfLines={2} ellipsizeMode='tail'>
            {title}
          </Text>
          <ShowCardDetail text={detail} />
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
  },
);
