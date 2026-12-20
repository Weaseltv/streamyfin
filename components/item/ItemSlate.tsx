import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { Image } from "expo-image";
import type React from "react";
import { useMemo } from "react";
import { Platform, View } from "react-native";
import { Badge } from "@/components/Badge";
import { PosterSnow } from "@/components/common/Christmas";
import { ItemImage } from "@/components/common/ItemImage";
import { Text } from "@/components/common/Text";
import { NeonBoard, typeAccent, typeLabel } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { formatEpisodeNumber } from "@/utils/episodes";
import { formatAirDate, runtimeTicksToMinutes } from "@/utils/time";
import { titlePosterArt } from "@/utils/titlePageArtwork";

interface Props {
  item: BaseItemDto;
  /** Show the 108×162 poster (movies). Series and episodes carry none. */
  poster?: boolean;
  /** Extra meta parts appended to the meta line ("2 seasons", "16 episodes"). */
  extraMeta?: (string | null | undefined)[];
  /** In place of the item's own title ("Mia and Me · Season 4"). */
  title?: string;
}

/**
 * Year (an episode's air date, as on the TV) · runtime · rating · score in
 * the type colour · RT badge.
 */
export const ItemMetaLine: React.FC<{
  item: BaseItemDto;
  extra?: (string | null | undefined)[];
}> = ({ item, extra = [] }) => {
  const accent = typeAccent(item);
  const airDate =
    item.Type === "Episode" ? formatAirDate(item.PremiereDate) : null;
  const parts = [
    airDate ?? (item.ProductionYear ? String(item.ProductionYear) : null),
    item.RunTimeTicks ? runtimeTicksToMinutes(item.RunTimeTicks) : null,
    ...extra,
    item.OfficialRating ?? null,
  ].filter(Boolean) as string[];
  return (
    <View
      className='flex flex-row flex-wrap items-center'
      style={{ gap: 10, marginTop: 6 }}
    >
      {parts.map((p, i) => (
        <Text key={i} variant='tally' style={{ color: NeonBoard.mid }}>
          {p}
        </Text>
      ))}
      {item.CommunityRating ? (
        <Text variant='tally' accent={accent}>
          {item.CommunityRating.toFixed(1)}
        </Text>
      ) : null}
      {item.CriticRating ? (
        <Badge
          text={`RT ${item.CriticRating}%`}
          tint={NeonBoard.mid}
          iconLeft={
            <Image
              source={
                item.CriticRating < 60
                  ? require("@/assets/images/rt_rotten.svg")
                  : require("@/assets/images/rt_fresh.svg")
              }
              style={{ width: 11, height: 11 }}
            />
          }
        />
      ) : null}
    </View>
  );
};

/**
 * The item slate that overlaps the backdrop: optional 108×162 poster with a
 * 1pt `line2` border, eyebrow "MOVIE · GENRES", the title in Audiowide (large,
 * shrinking to fit two lines, as the TV's hero title does), meta line.
 */
export const ItemSlate: React.FC<Props> = ({
  item,
  poster,
  extraMeta,
  title,
}) => {
  const accent = typeAccent(item);
  const eyebrow = useMemo(() => {
    const type =
      item.Type === "Episode"
        ? `${typeLabel(item)} · ${formatEpisodeNumber(item, { includeSeason: true })}`
        : typeLabel(item);
    const genres = item.Genres?.slice(0, 2).join(", ");
    return [type, genres].filter(Boolean).join(" · ");
  }, [item]);

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        paddingHorizontal: Sizes.gutter,
        gap: 16,
      }}
    >
      {poster ? (
        <View
          style={{
            width: 108,
            height: 162,
            borderWidth: 1,
            borderColor: NeonBoard.line2,
            backgroundColor: NeonBoard.card2,
            boxShadow: "0 8px 24px rgba(0,0,0,0.6)",
          }}
        >
          <ItemImage
            item={item}
            // Shared with the tap that opens the page; no fade on phones
            {...titlePosterArt()}
            priority='high'
            transition={Platform.isTV ? 300 : 0}
            style={{ width: "100%", height: "100%" }}
          />
          <PosterSnow />
        </View>
      ) : null}
      <View style={{ flex: 1, paddingBottom: 2 }}>
        <Text variant='eyebrow' accent={accent} numberOfLines={1}>
          {eyebrow}
        </Text>
        <Text
          variant='heroTitle'
          accent='#FFFFFF'
          numberOfLines={2}
          adjustsFontSizeToFit
          minimumFontScale={0.55}
          style={{ marginTop: 4 }}
        >
          {title ?? (item.Type === "Episode" ? item.SeriesName : item.Name)}
        </Text>
        {item.Type === "Episode" ? (
          <Text variant='rowTitle' numberOfLines={2} style={{ marginTop: 2 }}>
            {item.Name}
          </Text>
        ) : null}
        <ItemMetaLine item={item} extra={extraMeta} />
      </View>
    </View>
  );
};
