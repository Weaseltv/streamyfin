import { memo } from "react";
import { View } from "react-native";
import { RailSkeleton } from "@/components/home/RailSkeleton";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";

interface Props {
  isLoading: boolean;
}

const SECTIONS = [1, 2, 3] as const;

const CONTAINER_STYLE = {
  position: "absolute" as const,
  width: "100%" as const,
};

const SECTION_STYLE = { marginBottom: 16 };

const HEADER_ROW_STYLE = {
  marginHorizontal: Sizes.gutter,
  marginTop: 10,
  marginBottom: 12,
  paddingBottom: 6,
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
};

const HEADER_BAR_STYLE = {
  width: 120,
  height: 16,
  backgroundColor: NeonBoard.card2,
};

/** Three section-shaped `card2` blocks in place of the result rails while a search runs. */
export const LoadingSkeleton: React.FC<Props> = memo(function LoadingSkeleton({
  isLoading,
}) {
  if (!isLoading) return null;

  return (
    <View pointerEvents='none' style={CONTAINER_STYLE}>
      {SECTIONS.map((s) => (
        <View key={s} style={SECTION_STYLE}>
          <View style={HEADER_ROW_STYLE}>
            <View style={HEADER_BAR_STYLE} />
          </View>
          <RailSkeleton orientation={s === 3 ? "horizontal" : "vertical"} />
        </View>
      ))}
    </View>
  );
});
