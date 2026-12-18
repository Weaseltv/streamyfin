import { Feather, Ionicons } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { memo, type PropsWithChildren, useMemo } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";
import { Badge } from "@/components/Badge";
import { ProgressBar } from "@/components/common/ProgressBar";
import { WatchedIndicator } from "@/components/WatchedIndicator";
import { NeonBoard, typeAccent, typeLabel } from "@/constants/Colors";
import { glowChip } from "@/constants/neon";
import { useDownloadedItem } from "@/hooks/useDownloadedItem";
import { STREAMING_COLLECTION_TAG } from "@/utils/streamingCollections";

/** The TV's Watchlist heart (`ItemCardImage.kt`). */
const HEART = "#FF4444";

const BASE_FRAME_STYLE: ViewStyle = {
  borderWidth: 1,
  backgroundColor: NeonBoard.card2,
  overflow: "hidden",
};

const BADGE_POSITION_STYLE: ViewStyle = {
  position: "absolute",
  top: 6,
  left: 6,
};

const FAVORITE_STYLE: ViewStyle = {
  position: "absolute",
  right: 6,
  bottom: 8,
};

const DOWNLOAD_ALONE_STYLE: ViewStyle = {
  position: "absolute",
  right: 6,
  bottom: 8,
};

const DOWNLOAD_BESIDE_HEART_STYLE: ViewStyle = {
  position: "absolute",
  right: 24,
  bottom: 8,
};

interface Props {
  item: BaseItemDto;
  width: number;
  height: number;
  /** Type (or status) badge top-left. Defaults to the item's type label. */
  badge?: string | null;
  badgeColor?: string;
  /** Show the played check / unplayed count top-right. */
  watched?: boolean;
  /** Show the 3pt type-coloured progress at the bottom edge. */
  progress?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Keep count/played overlays proportional on resized collection posters. */
  indicatorScale?: number;
  /** False hides a show's unwatched-episode count; the played tick stays. */
  unplayedCount?: boolean;
}

/**
 * The card frame every poster and thumb shares: 1pt `line` border (`line2` on
 * streaming services, so Max's dark art keeps an edge), radius 0, badge
 * top-left, played square or count top-right, the Watchlist heart
 * bottom-right as on the TV, progress at the bottom edge, and the green
 * `download` glyph when the item is downloaded.
 */
export const PosterFrame = memo<PropsWithChildren<Props>>(function PosterFrame({
  item,
  width,
  height,
  badge,
  badgeColor,
  watched = true,
  progress = true,
  style,
  indicatorScale = 1,
  unplayedCount = true,
  children,
}) {
  const accent = badgeColor ?? typeAccent(item);
  const label = badge === undefined ? typeLabel(item) : badge;
  const downloaded = useDownloadedItem(item.Id);
  const favorite = item.UserData?.IsFavorite === true;
  const streaming =
    item.Type === "BoxSet" &&
    item.Tags?.includes(STREAMING_COLLECTION_TAG) === true;

  const borderColor = streaming ? NeonBoard.line2 : NeonBoard.line;
  const frameStyle = useMemo(
    () => [BASE_FRAME_STYLE, { width, height, borderColor }, style],
    [width, height, borderColor, style],
  );
  const badgeStyle = useMemo(
    () => [BADGE_POSITION_STYLE, glowChip(accent)],
    [accent],
  );
  const scaledIndicatorStyle = useMemo(
    () =>
      indicatorScale === 1
        ? undefined
        : ({
            position: "absolute",
            top: 0,
            right: 0,
            width: width / indicatorScale,
            height: height / indicatorScale,
            transform: [{ scale: indicatorScale }],
            transformOrigin: "top right",
          } as const),
    [indicatorScale, width, height],
  );

  return (
    <View style={frameStyle}>
      {children}
      {label ? (
        <Badge text={label} tint={accent} glow style={badgeStyle} />
      ) : null}
      {watched ? (
        indicatorScale === 1 ? (
          <WatchedIndicator item={item} unplayedCount={unplayedCount} />
        ) : (
          <View pointerEvents='none' style={scaledIndicatorStyle}>
            <WatchedIndicator item={item} unplayedCount={unplayedCount} />
          </View>
        )
      ) : null}
      {favorite ? (
        <View style={FAVORITE_STYLE}>
          <Ionicons name='heart' size={14} color={HEART} />
        </View>
      ) : null}
      {downloaded ? (
        <View
          style={favorite ? DOWNLOAD_BESIDE_HEART_STYLE : DOWNLOAD_ALONE_STYLE}
        >
          <Feather name='download' size={14} color={NeonBoard.green} />
        </View>
      ) : null}
      {progress ? <ProgressBar item={item} /> : null}
    </View>
  );
});
