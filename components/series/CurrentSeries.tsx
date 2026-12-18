import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { useAtomValue } from "jotai";
import type React from "react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View, type ViewProps } from "react-native";
import { NeonBoard } from "@/constants/Colors";
import { POSTER_CAROUSEL_HEIGHT } from "@/constants/Values";
import { apiAtom } from "@/providers/JellyfinProvider";
import { ImageWidths, POSTER_QUALITY } from "@/utils/imageSizes";
import { getPrimaryImageUrlById } from "@/utils/jellyfin/image/getPrimaryImageUrlById";
import { HorizontalScroll } from "../common/HorizontalScroll";
import { SectionHeader } from "../common/SectionHeader";
import { Text } from "../common/Text";
import { TouchableItemRouter } from "../common/TouchableItemRouter";
import Poster from "../posters/Poster";

interface Props extends ViewProps {
  item?: BaseItemDto | null;
}

const keyExtractor = (series: BaseItemDto) => series.Id ?? "series";

export const CurrentSeries: React.FC<Props> = ({ item, ...props }) => {
  const api = useAtomValue(apiAtom);
  const { t } = useTranslation();

  // Synthesize a display-only Series card from the episode so tapping it goes
  // through TouchableItemRouter (markNavTap, holdTappedCard, tap-time prefetch,
  // backdrop prefetch, and kid long-press guard) and shares the canonical
  // series poster cache URL.
  const seriesItem = useMemo<BaseItemDto | null>(() => {
    if (!item?.SeriesId) return null;
    const parentBackdropMatchesSeries =
      !item.ParentBackdropItemId || item.ParentBackdropItemId === item.SeriesId;
    return {
      Id: item.SeriesId,
      Type: "Series",
      Name: item.SeriesName,
      ImageTags: item.SeriesPrimaryImageTag
        ? { Primary: item.SeriesPrimaryImageTag }
        : undefined,
      BackdropImageTags: parentBackdropMatchesSeries
        ? item.ParentBackdropImageTags
        : undefined,
      ParentBackdropItemId: item.ParentBackdropItemId,
      ParentBackdropImageTags: item.ParentBackdropImageTags,
    };
  }, [
    item?.SeriesId,
    item?.SeriesName,
    item?.SeriesPrimaryImageTag,
    item?.ParentBackdropItemId,
    item?.ParentBackdropImageTags,
  ]);

  const data = useMemo(() => (seriesItem ? [seriesItem] : []), [seriesItem]);

  const posterUrl = useMemo(
    () =>
      seriesItem?.Id
        ? getPrimaryImageUrlById({
            api,
            id: seriesItem.Id,
            tag: seriesItem.ImageTags?.Primary,
            width: ImageWidths.posterCanonical,
            quality: POSTER_QUALITY,
          })
        : null,
    [api, seriesItem?.Id, seriesItem?.ImageTags?.Primary],
  );

  const renderItem = useCallback(
    (series: BaseItemDto) => (
      <TouchableItemRouter item={series} style={{ width: 110 }}>
        <Poster id={series.Id} url={posterUrl} />
        <Text variant='cardTitle' numberOfLines={1} style={{ marginTop: 6 }}>
          {series.Name}
        </Text>
      </TouchableItemRouter>
    ),
    [posterUrl],
  );

  if (!seriesItem) return null;

  return (
    <View {...props}>
      <SectionHeader title={t("item_card.series")} accent={NeonBoard.show} />
      <HorizontalScroll
        data={data}
        keyExtractor={keyExtractor}
        height={POSTER_CAROUSEL_HEIGHT}
        renderItem={renderItem}
      />
    </View>
  );
};
