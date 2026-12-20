import { memo } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { NeonBoard } from "@/constants/Colors";
import { glowProgress, Sizes } from "@/constants/neon";

interface Props {
  /** Played fraction, 0..1. Values outside the range are clamped. */
  progress: number;
  /** Buffered fraction, 0..1. Drawn behind the fill, ahead of the track. */
  buffered?: number;
  /** Fill colour: the item's type accent. */
  color?: string;
  height?: number;
  /** Neon glow under the fill (cards and the player use it). */
  glow?: boolean;
  style?: StyleProp<ViewStyle>;
}

const clamp = (n: number) =>
  Math.min(Math.max(Number.isFinite(n) ? n : 0, 0), 1);

const styles = StyleSheet.create({
  track: {
    backgroundColor: NeonBoard.line2,
    overflow: "visible",
  },
  defaultTrack: {
    height: Sizes.progress,
    backgroundColor: NeonBoard.line2,
    overflow: "visible",
  },
  bar: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
  },
  buffered: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: NeonBoard.low,
  },
});

/** A flat 3pt progress bar: `line2` track, accent fill with a glow. */
export const NeonProgress = memo<Props>(function NeonProgress({
  progress,
  buffered,
  color = NeonBoard.volt,
  height = Sizes.progress,
  glow = true,
  style,
}) {
  const pct = clamp(progress);
  const trackStyle =
    height === Sizes.progress
      ? style
        ? [styles.defaultTrack, style]
        : styles.defaultTrack
      : [styles.track, { height }, style];
  return (
    <View style={trackStyle}>
      {buffered !== undefined && (
        <View
          style={[styles.buffered, { width: `${clamp(buffered) * 100}%` }]}
        />
      )}
      <View
        style={[
          styles.bar,
          { width: `${pct * 100}%`, backgroundColor: color },
          glow ? glowProgress(color) : null,
        ]}
      />
    </View>
  );
});
