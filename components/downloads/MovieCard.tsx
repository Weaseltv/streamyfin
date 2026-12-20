import { Feather } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { Image } from "expo-image";
import type React from "react";
import { memo, useCallback, useMemo } from "react";
import { Pressable, View } from "react-native";
import { DownloadSize } from "@/components/downloads/DownloadSize";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { resolveDownloadedThumbnailUri } from "@/providers/Downloads/fileOperations";
import { formatEpisodeNumber } from "@/utils/episodes";
import { runtimeTicksToMinutes } from "@/utils/time";
import { Text } from "../common/Text";

const POSTER = { w: 40, h: 58 };
/** Episode stills are 16:9; same height as the poster, wider box. */
const STILL = { w: 103, h: 58 };
const ROW = 60;
const FULL_IMAGE_STYLE = { width: "100%", height: "100%" } as const;
const ROW_STYLE = {
  minHeight: ROW,
  flexDirection: "row" as const,
  alignItems: "center" as const,
  paddingLeft: Sizes.rowLead,
  paddingRight: Sizes.gutter,
  paddingVertical: 6,
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
};
const ROW_PRESSED_STYLE = [ROW_STYLE, { opacity: 0.7 }];
const pressableRowStyle = ({ pressed }: { pressed: boolean }) =>
  pressed ? ROW_PRESSED_STYLE : ROW_STYLE;

const ART_BOX_BASE = {
  backgroundColor: NeonBoard.card2,
  borderWidth: 1,
  borderColor: NeonBoard.line,
  overflow: "hidden" as const,
  alignItems: "center" as const,
  justifyContent: "center" as const,
};
const POSTER_BOX_STYLE = { ...ART_BOX_BASE, width: POSTER.w, height: POSTER.h };
const STILL_BOX_STYLE = { ...ART_BOX_BASE, width: STILL.w, height: STILL.h };
const BODY_STYLE = { flex: 1, marginLeft: 12, marginRight: 8 };
const TITLE_STYLE = { fontSize: 16 };
const META_ROW_STYLE = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  marginTop: 3,
};
const CHEVRON_STYLE = { marginLeft: 12 };

interface MovieCardProps {
  item: BaseItemDto;
  sizeBytes?: number;
  onPress?: (item: BaseItemDto) => void;
  onLongPress?: (item: BaseItemDto) => void;
}

/**
 * A downloaded movie, episode or other single item as a 60 hairline row:
 * artwork (40×58 poster, or a 103×58 still for episodes), title,
 * "2026 · 2h 0m · 1.4 GB" meta ("S1:E2 · 42m · 150 MB" for episodes), the
 * green `download` glyph and a chevron. Long press asks to delete it.
 */
export const MovieCard: React.FC<MovieCardProps> = memo(function MovieCard({
  item,
  sizeBytes,
  onPress,
  onLongPress,
}: MovieCardProps) {
  const isEpisode = item.Type === "Episode";
  const thumbnailUri = useMemo(
    () => resolveDownloadedThumbnailUri(item?.Id),
    [item?.Id],
  );
  const imageSource = useMemo(
    () => (thumbnailUri ? { uri: thumbnailUri } : undefined),
    [thumbnailUri],
  );
  const sizeItems = useMemo(
    () => (sizeBytes === undefined ? [item] : null),
    [item, sizeBytes],
  );

  const handlePress = useCallback(() => {
    onPress?.(item);
  }, [onPress, item]);

  const handleLongPress = useCallback(() => {
    onLongPress?.(item);
  }, [onLongPress, item]);

  return (
    <Pressable
      onPress={onPress ? handlePress : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      unstable_pressDelay={150}
      style={pressableRowStyle}
    >
      <View style={isEpisode ? STILL_BOX_STYLE : POSTER_BOX_STYLE}>
        {imageSource ? (
          <Image
            source={imageSource}
            recyclingKey={item.Id}
            cachePolicy='memory-disk'
            transition={0}
            style={FULL_IMAGE_STYLE}
            contentFit='cover'
          />
        ) : (
          <Feather
            name={isEpisode ? "tv" : "film"}
            size={16}
            color={NeonBoard.low}
          />
        )}
      </View>
      <View style={BODY_STYLE}>
        <Text variant='rowTitle' numberOfLines={1} style={TITLE_STYLE}>
          {item.Name}
        </Text>
        <View style={META_ROW_STYLE}>
          <Text variant='meta' muted numberOfLines={1}>
            {[
              isEpisode
                ? `${formatEpisodeNumber(item, { includeSeason: true, fallback: "0" })}`
                : item.ProductionYear,
              item.RunTimeTicks
                ? runtimeTicksToMinutes(item.RunTimeTicks)
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            {" · "}
          </Text>
          {sizeBytes !== undefined ? (
            <Text variant='meta' muted>
              {sizeBytes.bytesToReadable()}
            </Text>
          ) : (
            <DownloadSize items={sizeItems!} />
          )}
        </View>
      </View>
      <Feather name='download' size={18} color={NeonBoard.green} />
      <Feather
        name='chevron-right'
        size={18}
        color={NeonBoard.low}
        style={CHEVRON_STYLE}
      />
    </Pressable>
  );
});
