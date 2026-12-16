import { useSegments } from "expo-router";
import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useChristmas } from "@/components/common/Christmas";
import { useNativePlayer } from "@/providers/NativePlayerProvider";
import { canShowSnow } from "@/utils/christmas";

// Two seamless tiles per layer. Only the two parent transforms animate, on
// the native driver, so scrolling and artwork loading don't compete with JS.
function SnowLayer({
  height,
  count,
  speed,
  seed,
}: {
  height: number;
  count: number;
  speed: number;
  seed: number;
}) {
  const [phase] = useState(() => new Animated.Value(0));
  useEffect(() => {
    phase.setValue(0);
    const loop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: Math.round((height / speed) * 1000),
        easing: Easing.linear,
        isInteraction: false,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, height, speed]);

  const drift = phase.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [0, seed * 10, 0, -seed * 10, 0],
  });
  return (
    <Animated.View
      style={[
        { position: "absolute", top: 0, width: "100%", height: height * 2 },
        {
          transform: [
            {
              translateY: phase.interpolate({
                inputRange: [0, 1],
                outputRange: [-height, 0],
              }),
            },
            { translateX: drift },
          ],
        },
      ]}
    >
      {[0, 1].map((tile) => (
        <View key={tile} style={{ height }}>
          {Array.from({ length: count }, (_, index) => {
            const size = 2 + ((index * 3) % 5) * 0.5;
            return (
              <View
                key={index}
                style={{
                  position: "absolute",
                  left: `${(index * 61.8034 + (seed === 1 ? 3 : 37)) % 100}%`,
                  top: `${((index + (seed === 1 ? 0.23 : 0.76)) * 100) / count}%`,
                  width: size,
                  height: size,
                  borderRadius: size / 2,
                  backgroundColor: "white",
                  opacity: 0.58 + 0.08 * (index % 4),
                }}
              />
            );
          })}
        </View>
      ))}
    </Animated.View>
  );
}

function ActiveSnowfall() {
  const [motion, setMotion] = useState(false);
  const [active, setActive] = useState(AppState.currentState === "active");
  const [height, setHeight] = useState(0);
  const { width } = useWindowDimensions();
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
  // Split the same density as WeaselTV (one flake per 9,600 pt²) across two layers.
  const count = Math.max(
    11,
    Math.min(41, Math.round((width * height) / 19200)),
  );
  return (
    <View
      style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}
      pointerEvents='none'
      accessibilityElementsHidden
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
    >
      {height > 0 && (
        <>
          <SnowLayer height={height} count={count} speed={31} seed={1} />
          <SnowLayer height={height} count={count} speed={49} seed={-1} />
        </>
      )}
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
