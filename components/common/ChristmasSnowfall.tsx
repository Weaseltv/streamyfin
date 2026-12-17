import { useSegments } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { AccessibilityInfo, AppState, StyleSheet, View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { useChristmas } from "@/components/common/Christmas";
import { useNativePlayer } from "@/providers/NativePlayerProvider";
import { canShowSnow } from "@/utils/christmas";
import { type Snowflake, snowField, snowPose } from "@/utils/snowfall";

const textures = [
  require("@/assets/images/christmas/Flurry0.png"),
  require("@/assets/images/christmas/Flurry1.png"),
  require("@/assets/images/christmas/Flurry2.png"),
  require("@/assets/images/christmas/Crystal0.png"),
  require("@/assets/images/christmas/Crystal1.png"),
  require("@/assets/images/christmas/Crystal2.png"),
];

function Flake({
  flake,
  height,
  time,
}: {
  flake: Snowflake;
  height: number;
  time: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const pose = snowPose(flake, time.value, height);
    return {
      opacity: pose.opacity,
      transform: [
        { translateX: pose.x },
        { translateY: pose.y },
        { rotate: `${pose.angle}deg` },
        { scaleX: pose.scale },
      ],
    };
  });
  return (
    <Animated.Image
      accessible={false}
      source={textures[flake.texture]}
      fadeDuration={0}
      style={[
        {
          position: "absolute",
          left: -flake.size / 2,
          top: -flake.size / 2,
          width: flake.size,
          height: flake.size,
        },
        style,
      ]}
    />
  );
}

function SnowLayer({ width, height }: { width: number; height: number }) {
  const flakes = useMemo(() => snowField(width, height), [width, height]);
  // One clock on the UI thread. No JS timers or React state updates per frame.
  const time = useSharedValue(0);
  useFrameCallback(({ timestamp }) => {
    if (timestamp - time.value * 1000 >= 32) {
      time.value = timestamp / 1000;
    }
  });
  return flakes.map((flake, index) => (
    <Flake key={index} flake={flake} time={time} height={height} />
  ));
}

function ActiveSnowfall() {
  const [motion, setMotion] = useState(false);
  const [active, setActive] = useState(AppState.currentState === "active");
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    let pending = true;
    const state = AppState.addEventListener("change", (value) =>
      setActive(value === "active"),
    );
    const reduce = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (enabled) => {
        pending = false;
        setMotion(!enabled);
      },
    );
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (pending) setMotion(!enabled);
    });
    return () => {
      pending = false;
      state.remove();
      reduce.remove();
    };
  }, []);
  if (!motion || !active) return null;
  return (
    <View
      style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}
      pointerEvents='none'
      accessibilityElementsHidden
      importantForAccessibility='no-hide-descendants'
      onLayout={({
        nativeEvent: {
          layout: { width, height },
        },
      }) => setSize({ width, height })}
    >
      {size.width > 0 && size.height > 0 && <SnowLayer {...size} />}
    </View>
  );
}

export function ChristmasSnowfall() {
  const segments = useSegments();
  const { isActive } = useNativePlayer();
  return useChristmas() && canShowSnow(segments, isActive) ? (
    <ActiveSnowfall />
  ) : null;
}
