import { memo, useMemo } from "react";
import { View } from "react-native";
import { NeonBoard } from "@/constants/Colors";
import { Text } from "../common/Text";

/** Width of one hour in the guide grid; half-hour headers are half of it. */
export const GUIDE_HOUR_WIDTH = 216;
export const GUIDE_HALF_HOUR_WIDTH = GUIDE_HOUR_WIDTH / 2;

let cachedGuideTimeFormatter: Intl.DateTimeFormat | null = null;

/**
 * Shared cached `Intl.DateTimeFormat` for LiveTV Guide headers and cells so
 * Guide mount avoids constructing 400–1,200 formatter instances via
 * `Date#toLocaleTimeString`.
 */
export function formatGuideTime(date: Date): string {
  if (!cachedGuideTimeFormatter) {
    cachedGuideTimeFormatter = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return cachedGuideTimeFormatter.format(date);
}

const HEADER_BASE_STYLE = {
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
} as const;

const SLOT_STYLE = {
  width: GUIDE_HALF_HOUR_WIDTH,
  justifyContent: "center",
  paddingLeft: 8,
  borderLeftWidth: 1,
  borderLeftColor: NeonBoard.line,
} as const;

/** The grid starts at the top of the current hour. */
export const guideGridStart = (now = new Date()): Date => {
  const start = new Date(now);
  start.setMinutes(0, 0, 0);
  return start;
};

/** Half-hour headers in cyan-tinted `tally` type on a `line` rule. */
export const HourHeader = memo(function HourHeader({
  height,
  gridStart,
}: {
  height: number;
  gridStart: Date;
}) {
  const gridStartMs = gridStart.getTime();
  const slots = useMemo(() => {
    const start = new Date(gridStartMs);
    const end = new Date(gridStartMs);
    end.setHours(24, 0, 0, 0);
    const result: { key: number; label: string }[] = [];
    for (let ms = start.getTime(); ms < end.getTime(); ms += 30 * 60000) {
      result.push({
        key: ms,
        label: formatGuideTime(new Date(ms)),
      });
    }
    return result;
  }, [gridStartMs]);

  const containerStyle = useMemo(
    () => [HEADER_BASE_STYLE, { height }],
    [height],
  );

  return (
    <View className='flex flex-row' style={containerStyle}>
      {slots.map((slot) => (
        <View key={slot.key} style={SLOT_STYLE}>
          <Text
            variant='tally'
            allowFontScaling={false}
            accent={NeonBoard.cyan}
          >
            {slot.label}
          </Text>
        </View>
      ))}
    </View>
  );
});
