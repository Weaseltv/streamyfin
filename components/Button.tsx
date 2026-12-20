import type React from "react";
import {
  type PropsWithChildren,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  Text as RNText,
  type StyleProp,
  StyleSheet,
  TouchableOpacity,
  View,
  type ViewStyle,
} from "react-native";
import Reanimated, {
  cancelAnimation,
  Easing as ReanimatedEasing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { NeonBoard } from "@/constants/Colors";
import { glow, glowButton, Sizes } from "@/constants/neon";
import { useHaptic } from "@/hooks/useHaptic";
import { useAccent } from "@/utils/atoms/pageAccent";
import { scaleSize } from "@/utils/scaleSize";
import { Text } from "./common/Text";
import { Loader } from "./Loader";

const getColorClasses = (
  color: "primary" | "red" | "black" | "transparent" | "white",
  variant: "solid" | "border",
  focused: boolean,
): string => {
  if (variant === "border") {
    switch (color) {
      case "primary":
        return focused
          ? "bg-transparent border-2 border-white"
          : "bg-transparent border-2 border-volt";
      case "red":
        return focused
          ? "bg-transparent border-2 border-red-400"
          : "bg-transparent border-2 border-red-600";
      case "black":
        return focused
          ? "bg-transparent border-2 border-neutral-700"
          : "bg-transparent border-2 border-neutral-900";
      case "white":
        return focused
          ? "bg-transparent border-2 border-gray-100"
          : "bg-transparent border-2 border-white";
      case "transparent":
        return focused
          ? "bg-transparent border-2 border-gray-400"
          : "bg-transparent border-2 border-gray-600";
      default:
        return "";
    }
  } else {
    switch (color) {
      case "primary":
        return focused
          ? "bg-white border-2 border-white"
          : "bg-volt border border-volt";
      case "red":
        return "bg-red-600";
      case "black":
        return "bg-neutral-900";
      case "white":
        return focused
          ? "bg-gray-100 border-2 border-gray-300"
          : "bg-white border border-gray-200";
      case "transparent":
        return "bg-transparent";
      default:
        return "";
    }
  }
};

/**
 * The WeaselPlex Android TV Settings pulse (`SettingsLook.FOCUS_PULSE_MS`
 * and friends in Wholphin): one breath every 1.6 s, starting bright, the
 * glow swelling from 0.7x to 1.6x and the fill lifting 32 % towards white
 * at the peak. Steady at the peak when the system reduces motion.
 */
const PULSE_HALF_MS = 800;
const PULSE_FILL_LIFT = 0.32;

/** The resting glow under a pulsing button: the TV's low, 0.7x of `glowButton`. */
const pulseRestGlow = (tone: string) => glow(tone, 13, 0.32);

/**
 * Drawn inside a pulsing button, under its label: the swelling glow (outside
 * the button's edges) and the white lift over its fill.
 */
const ButtonPulse: React.FC<{ tone: string }> = ({ tone }) => {
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    cancelAnimation(pulse);
    pulse.value = 1;
    if (reduceMotion) return;
    pulse.value = withRepeat(
      withTiming(0, {
        duration: PULSE_HALF_MS,
        easing: ReanimatedEasing.inOut(ReanimatedEasing.ease),
      }),
      -1,
      true,
    );
    return () => cancelAnimation(pulse);
  }, [reduceMotion, pulse]);
  const glowStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const liftStyle = useAnimatedStyle(() => ({
    opacity: PULSE_FILL_LIFT * pulse.value,
  }));
  return (
    <>
      <Reanimated.View
        pointerEvents='none'
        style={[StyleSheet.absoluteFill, glow(tone, 29, 0.6), glowStyle]}
      />
      <Reanimated.View
        pointerEvents='none'
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: "#FFFFFF" },
          liftStyle,
        ]}
      />
    </>
  );
};

export interface ButtonProps
  extends React.ComponentProps<typeof TouchableOpacity> {
  onPress?: () => void;
  className?: string;
  textClassName?: string;
  disabled?: boolean;
  children?: string | ReactNode;
  loading?: boolean;
  /**
   * Legacy colour roles. `primary` is the page / item accent (override with
   * `accent`), `red` is destructive, `white` an outline in `text`, `black` /
   * `transparent` a quiet outline in `line2`.
   */
  color?: "primary" | "red" | "black" | "transparent" | "white";
  /** `solid` = filled primary with a glow; `border` = 1pt outline. */
  variant?: "solid" | "border";
  /** Hex accent for the button: the section or item type colour. */
  accent?: string;
  /** 34 high instead of 48 (the hero RESUME, the next-up RESUME). */
  compact?: boolean;
  iconRight?: ReactNode;
  iconLeft?: ReactNode;
  justify?: "center" | "between";
  /**
   * A filled button breathes like a focused WeaselPlex TV Settings row (the
   * one action a sheet wants pressed). Ignored while disabled or loading.
   */
  pulse?: boolean;
}

const TVButton: React.FC<PropsWithChildren<ButtonProps>> = ({
  onPress,
  className = "",
  color = "primary",
  variant = "solid",
  children,
}) => {
  const [focused, setFocused] = useState(false);
  const scale = useRef(new Animated.Value(1)).current;

  const animateTo = (v: number) =>
    Animated.timing(scale, {
      toValue: v,
      duration: 130,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();

  const colorClasses = getColorClasses(color, variant, focused);
  const textColorClass =
    variant === "solid" && (color === "white" || color === "primary")
      ? "text-stage"
      : "text-white";

  return (
    <Pressable
      className='w-full'
      onPress={onPress}
      onFocus={() => {
        setFocused(true);
        animateTo(1.03);
      }}
      onBlur={() => {
        setFocused(false);
        animateTo(1);
      }}
    >
      <Animated.View
        style={{
          transform: [{ scale }],
          shadowColor: "#ffffff",
          shadowOffset: { width: 0, height: 0 },
          shadowOpacity: focused ? 0.5 : 0,
          shadowRadius: focused ? scaleSize(10) : 0,
          elevation: focused ? 12 : 0, // Android glow
        }}
      >
        <View
          style={{
            borderRadius: scaleSize(16),
            paddingVertical: scaleSize(14),
            alignItems: "center",
            justifyContent: "center",
          }}
          className={`${colorClasses} ${className}`}
        >
          <RNText
            style={{
              fontSize: scaleSize(20),
              fontWeight: "bold",
            }}
            className={textColorClass}
          >
            {children}
          </RNText>
        </View>
      </Animated.View>
    </Pressable>
  );
};

const PhoneButton: React.FC<PropsWithChildren<ButtonProps>> = ({
  onPress,
  className = "",
  textClassName = "",
  disabled = false,
  loading = false,
  color = "primary",
  variant = "solid",
  accent,
  compact = false,
  iconRight,
  iconLeft,
  children,
  justify = "center",
  pulse = false,
  style,
  ...props
}) => {
  const lightHapticFeedback = useHaptic("light");

  const isInactive = disabled || loading;
  const isOutline =
    variant === "border" || color === "black" || color === "transparent";
  // As on the TV, a plain outline button rests on a grey `line2` border with
  // a white label; only an explicit accent, red or white colours it.
  const quiet =
    color === "black" ||
    color === "transparent" ||
    (color === "primary" && !accent);
  const explicitTone =
    accent ??
    (color === "red"
      ? NeonBoard.red
      : color === "white"
        ? NeonBoard.text
        : color === "black" || color === "transparent"
          ? NeonBoard.line2
          : isOutline && quiet
            ? NeonBoard.line2
            : null);
  const tone = useAccent(explicitTone);

  const pulsing = pulse && !isOutline && !isInactive;
  const box: ViewStyle = isOutline
    ? {
        height: compact ? Sizes.buttonCompact : Sizes.outline,
        borderWidth: 1,
        borderColor: isInactive || quiet ? NeonBoard.line2 : tone,
        backgroundColor: "transparent",
      }
    : {
        height: compact ? Sizes.buttonCompact : Sizes.button,
        backgroundColor: isInactive ? NeonBoard.card2 : tone,
        ...(isInactive
          ? null
          : pulsing
            ? pulseRestGlow(tone)
            : glowButton(tone)),
      };
  const labelColor = isInactive
    ? NeonBoard.low
    : isOutline
      ? quiet
        ? NeonBoard.text
        : tone
      : NeonBoard.onAccent;

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      className={`items-center justify-center ${className}`}
      style={[
        { paddingHorizontal: 20, justifyContent: "center" },
        box,
        style as StyleProp<ViewStyle>,
      ]}
      onPress={() => {
        if (!loading && !disabled && onPress) {
          onPress();
          lightHapticFeedback();
        }
      }}
      disabled={isInactive}
      {...props}
    >
      {pulsing ? <ButtonPulse tone={tone} /> : null}
      {loading ? (
        <Loader color={labelColor} />
      ) : (
        <View
          // w-full only when the layout actually needs the full width
          // (label-left / icon-right). For the default centred label it is
          // not just unnecessary but harmful: inside an auto-width parent in
          // a flex row, Yoga resolves width:100% against the *available*
          // width, so the button's flex basis became the entire row and
          // squeezed its siblings to nothing — see the series Next Up row.
          className={`flex flex-row items-center ${
            justify === "between" ? "w-full justify-between" : "justify-center"
          }`}
          style={{ gap: 10 }}
        >
          {iconLeft ?? null}
          <Text
            variant='button'
            numberOfLines={1}
            allowFontScaling={false}
            className={textClassName}
            style={{ color: labelColor }}
          >
            {children}
          </Text>
          {iconRight ?? null}
        </View>
      )}
    </TouchableOpacity>
  );
};

/**
 * Neon Board button, styled after WeaselPlex TV. Primary: 56 high, filled
 * accent, `onAccent` Exo 2 700 uppercase label, glow `0 0 18` at 0.45.
 * Outline: 52 high, 1pt `line2` border and white label (accent, red or white
 * when asked). Pressed = 0.85 opacity, disabled = `line2` border with a
 * `low` label.
 */
export const Button: React.FC<PropsWithChildren<ButtonProps>> = (props) => {
  if (Platform.isTV) return <TVButton {...props} />;
  return <PhoneButton {...props} />;
};
