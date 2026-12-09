import { Feather, Ionicons } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type { PropsWithChildren } from "react";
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
export const PosterFrame: React.FC<PropsWithChildren<Props>> = ({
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
}) => {
  const accent = badgeColor ?? typeAccent(item);
  const label = badge === undefined ? typeLabel(item) : badge;
  const downloaded = useDownloadedItem(item.Id);
  const favorite = item.UserData?.IsFavorite === true;
  const streaming =
    item.Type === "BoxSet" &&
    item.Tags?.includes(STREAMING_COLLECTION_TAG) === true;

  return (
    <View
      style={[
        {
          width,
          height,
          borderWidth: 1,
          borderColor: streaming ? NeonBoard.line2 : NeonBoard.line,
          backgroundColor: NeonBoard.card2,
          overflow: "hidden",
        },
        style,
      ]}
    >
      {children}
      {label ? (
        <Badge
          text={label}
          tint={accent}
          glow
          style={[{ position: "absolute", top: 6, left: 6 }, glowChip(accent)]}
        />
      ) : null}
      {watched ? (
        indicatorScale === 1 ? (
          <WatchedIndicator item={item} unplayedCount={unplayedCount} />
        ) : (
          <View
            pointerEvents='none'
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              width: width / indicatorScale,
              height: height / indicatorScale,
              transform: [{ scale: indicatorScale }],
              transformOrigin: "top right",
            }}
          >
            <WatchedIndicator item={item} unplayedCount={unplayedCount} />
          </View>
        )
      ) : null}
      {favorite ? (
        <View style={{ position: "absolute", right: 6, bottom: 8 }}>
          <Ionicons name='heart' size={14} color={HEART} />
        </View>
      ) : null}
      {downloaded ? (
        <View
          style={{ position: "absolute", right: favorite ? 24 : 6, bottom: 8 }}
        >
          <Feather name='download' size={14} color={NeonBoard.green} />
        </View>
      ) : null}
      {progress ? <ProgressBar item={item} /> : null}
    </View>
  );
};
