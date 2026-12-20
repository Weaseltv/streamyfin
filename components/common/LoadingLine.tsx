import { useEffect } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { NeonBoard } from "@/constants/Colors";
import { glowOverline } from "@/constants/neon";
import { useAccent } from "@/utils/atoms/pageAccent";

interface Props {
  accent?: string;
  /** Renders nothing when false, so callers can mount it unconditionally. */
  active?: boolean;
}

const IS_ANDROID = Platform.OS === "android";

const styles = StyleSheet.create({
  track: {
    height: 2,
    backgroundColor: NeonBoard.line2,
    overflow: "hidden",
  },
  bar: {
    width: "40%",
    height: 2,
  },
});

const ActiveLoadingLine: React.FC<{ accent?: string }> = ({
  accent: accentProp,
}) => {
  const accent = useAccent(accentProp);
  const x = useSharedValue(-1);
  useEffect(() => {
    cancelAnimation(x);
    x.value = -1;
    x.value = withRepeat(
      withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
      -1,
      false,
    );
    return () => cancelAnimation(x);
  }, [x]);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: `${x.value * 100}%` }],
  }));
  return (
    <View accessibilityRole='progressbar' style={styles.track}>
      <Animated.View
        style={[
          styles.bar,
          { backgroundColor: accent },
          IS_ANDROID ? null : glowOverline(accent),
          style,
        ]}
      />
    </View>
  );
};

/**
 * The 2pt accent loading line that sits under the brand row while a page
 * loads. Never a spinner over content: the sweep runs on the `line2` track
 * and the content area stays on the stage.
 */
export const LoadingLine: React.FC<Props> = ({ accent, active = true }) => {
  if (!active) return null;
  return <ActiveLoadingLine accent={accent} />;
};
