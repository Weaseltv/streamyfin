import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import { memo, useCallback, useMemo } from "react";
import { Pressable, type StyleProp, View, type ViewStyle } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
} from "react-native-reanimated";
import { NeonBoard } from "@/constants/Colors";
import { glowRule, rgba, Sizes } from "@/constants/neon";
import { Text } from "../common/Text";
import { GUIDE_HOUR_WIDTH } from "./HourHeader";

export const GUIDE_ROW_HEIGHT = 64;

const LIVE_BG = rgba(NeonBoard.cyan, 0.09);

const ROW_STYLE = {
  height: GUIDE_ROW_HEIGHT,
  flexDirection: "row",
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
} as const;

const HIDDEN_ROW_STYLE = { height: GUIDE_ROW_HEIGHT } as const;

const CELL_BASE_STYLE = {
  height: "100%",
  position: "absolute",
  top: 0,
  bottom: 0,
  borderLeftWidth: 1,
  borderLeftColor: NeonBoard.line,
  overflow: "hidden",
  justifyContent: "center",
} as const;

const LIVE_TALLY_STYLE: StyleProp<ViewStyle> = [
  {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: Sizes.tally,
    backgroundColor: NeonBoard.cyan,
  },
  glowRule(NeonBoard.cyan),
];

const LABEL_BASE_STYLE = { paddingHorizontal: 10 } as const;
const LIVE_TIME_STYLE = { color: NeonBoard.cyan, marginTop: 2 } as const;
const IDLE_TIME_STYLE = { color: NeonBoard.mid, marginTop: 2 } as const;

const timeRange = (s?: string | null, e?: string | null) => {
  if (!s || !e) return "";
  const f = (d: Date) =>
    d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `${f(new Date(s))} – ${f(new Date(e))}`;
};

type PositionedProgram = {
  item: BaseItemDto;
  position: number;
  width: number;
  /** Precomputed once per programme, not on every render. */
  timeLabel: string;
  startMs: number;
  endMs: number;
};

/**
 * One programme cell. Uses a lightweight `Pressable` delegating to the page's
 * shared tap/long-press callbacks instead of mounting a full
 * `TouchableItemRouter` per cell.
 */
const GuideCell = memo(function GuideCell({
  program: p,
  live,
  scrollX,
  onPress,
  onLongPress,
}: {
  program: PositionedProgram;
  live: boolean;
  scrollX?: SharedValue<number>;
  onPress?: (program: BaseItemDto) => void;
  onLongPress?: (program: BaseItemDto) => void;
}) {
  const labelStyle = useAnimatedStyle(() => {
    const x = scrollX?.value ?? 0;
    const shift = x > p.position ? x - p.position : 0;
    // Stop pinning once the label would run out of its own cell.
    return {
      transform: [{ translateX: Math.min(shift, Math.max(p.width - 40, 0)) }],
    };
  }, [p.position, p.width]);

  const handlePress = useCallback(() => {
    onPress?.(p.item);
  }, [onPress, p.item]);

  const handleLongPress = useCallback(() => {
    onLongPress?.(p.item);
  }, [onLongPress, p.item]);

  return (
    <Pressable
      onPress={onPress ? handlePress : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      style={[
        CELL_BASE_STYLE,
        {
          width: p.width,
          left: p.position,
          backgroundColor: live ? LIVE_BG : "transparent",
        },
      ]}
    >
      {live ? <View style={LIVE_TALLY_STYLE} /> : null}
      <Animated.View style={[LABEL_BASE_STYLE, labelStyle]}>
        <Text variant='cardTitle' numberOfLines={1}>
          {p.item.Name}
        </Text>
        <Text
          variant='caption'
          numberOfLines={1}
          style={live ? LIVE_TIME_STYLE : IDLE_TIME_STYLE}
        >
          {p.timeLabel}
        </Text>
      </Animated.View>
    </Pressable>
  );
});

/**
 * One channel row: programme cells laid out by absolute time from the grid
 * start (216 per hour), 1pt `line` left border, title 13/600, time 11 `mid`;
 * the current programme fills cyan at 0.09 with a 3pt cyan tally.
 *
 * Accepts pre-grouped channel programs from `guide.tsx` (eliminating O(C*N)
 * scans across all channels) and shared press handlers.
 */
export const LiveTVGuideRow = memo(function LiveTVGuideRow({
  channel,
  programs,
  gridStart,
  scrollX,
  now,
  nowMs: nowMsProp,
  isVisible = true,
  onProgramPress,
  onProgramLongPress,
}: {
  channel: BaseItemDto;
  programs?: BaseItemDto[] | null;
  gridStart: Date;
  scrollX?: SharedValue<number>;
  now?: Date;
  nowMs?: number;
  isVisible?: boolean;
  onProgramPress?: (program: BaseItemDto) => void;
  onProgramLongPress?: (program: BaseItemDto) => void;
}) {
  const start0 = gridStart.getTime();
  const programsWithPositions = useMemo<PositionedProgram[]>(() => {
    if (!programs?.length) return [];
    const positioned: PositionedProgram[] = [];
    for (const p of programs) {
      if (
        (p.ChannelId && channel.Id && p.ChannelId !== channel.Id) ||
        !p.StartDate ||
        !p.EndDate
      ) {
        continue;
      }
      const startMs = new Date(p.StartDate).getTime();
      const endMs = new Date(p.EndDate).getTime();
      const s = Math.max(startMs, start0);
      const width = Math.max(((endMs - s) / 3600000) * GUIDE_HOUR_WIDTH, 0);
      if (width <= 0) continue;
      positioned.push({
        item: p,
        width,
        position: ((s - start0) / 3600000) * GUIDE_HOUR_WIDTH,
        startMs,
        endMs,
        timeLabel: timeRange(p.StartDate, p.EndDate),
      });
    }
    return positioned;
  }, [programs, channel.Id, start0]);

  if (!isVisible) {
    return <View style={HIDDEN_ROW_STYLE} />;
  }

  const nowMs = nowMsProp ?? (now ?? new Date()).getTime();
  return (
    <View style={ROW_STYLE}>
      {programsWithPositions.map((p) => (
        <GuideCell
          key={p.item.Id ?? `${p.startMs}`}
          program={p}
          live={nowMs >= p.startMs && nowMs <= p.endMs}
          scrollX={scrollX}
          onPress={onProgramPress}
          onLongPress={onProgramLongPress}
        />
      ))}
    </View>
  );
});
