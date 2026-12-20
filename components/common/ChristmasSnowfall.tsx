import { useAtomValue } from "jotai";
import { memo, useEffect, useMemo, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  InteractionManager,
  StyleSheet,
  View,
} from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { useChristmas } from "@/components/common/Christmas";
import { useNativePlayer } from "@/providers/NativePlayerProvider";
import { startupReadySessionAtom } from "@/utils/atoms/startupReady";
import {
  MAX_MOBILE_SNOWFLAKES,
  type Snowflake,
  snowBreeze,
  snowField,
  snowPose,
} from "@/utils/snowfall";
import {
  isPlayerRouteAtom,
  isSnowfallPausedForTransition,
  subscribeSnowfallTransition,
} from "@/utils/snowfallTransition";

const textures = [
  require("@/assets/images/christmas/Flurry0.png"),
  require("@/assets/images/christmas/Flurry1.png"),
  require("@/assets/images/christmas/Flurry2.png"),
  require("@/assets/images/christmas/Crystal0.png"),
  require("@/assets/images/christmas/Crystal1.png"),
  require("@/assets/images/christmas/Crystal2.png"),
];

const Flake = memo(function Flake({
  flake,
  height,
  time,
  breeze,
}: {
  flake: Snowflake;
  height: number;
  time: SharedValue<number>;
  breeze: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const pose = snowPose(flake, time.value, height, breeze.value);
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
});

function SnowLayer({ width, height }: { width: number; height: number }) {
  const flakes = useMemo(
    () => snowField(width, height, MAX_MOBILE_SNOWFLAKES),
    [width, height],
  );
  // One clock + one hoisted breeze value on the UI thread. No JS timers or
  // React state updates per frame, and paused during push/pop transitions.
  const time = useSharedValue(0);
  const breeze = useSharedValue(0);
  const frameCallback = useFrameCallback(({ timestamp }) => {
    if (timestamp - time.value * 1000 >= 32) {
      const seconds = timestamp / 1000;
      breeze.value = snowBreeze(seconds);
      time.value = seconds;
    }
  }, !isSnowfallPausedForTransition());

  useEffect(() => {
    frameCallback.setActive(!isSnowfallPausedForTransition());
    const unsubscribe = subscribeSnowfallTransition((paused) => {
      frameCallback.setActive(!paused);
    });
    return () => {
      unsubscribe();
      frameCallback.setActive(false);
    };
  }, [frameCallback]);

  return flakes.map((flake, index) => (
    <Flake
      key={index}
      flake={flake}
      time={time}
      breeze={breeze}
      height={height}
    />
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

const STARTUP_SETTLE_MS = 600;

export function ChristmasSnowfall() {
  const christmas = useChristmas();
  const isPlayerRoute = useAtomValue(isPlayerRouteAtom);
  const startupReadySession = useAtomValue(startupReadySessionAtom);
  const { isActive } = useNativePlayer();
  const [startupSettled, setStartupSettled] = useState(false);

  useEffect(() => {
    if (!christmas || startupReadySession === null) {
      setStartupSettled(false);
      return;
    }
    let cancelled = false;
    let interactionHandle: ReturnType<
      typeof InteractionManager.runAfterInteractions
    > | null = null;
    const timer = setTimeout(() => {
      if (cancelled) return;
      interactionHandle = InteractionManager.runAfterInteractions(() => {
        if (!cancelled) setStartupSettled(true);
      });
    }, STARTUP_SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      interactionHandle?.cancel();
    };
  }, [christmas, startupReadySession]);

  return christmas && startupSettled && !isActive && !isPlayerRoute ? (
    <ActiveSnowfall />
  ) : null;
}
