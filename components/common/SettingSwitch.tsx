import type React from "react";
import { memo, useEffect, useRef } from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  type SwitchProps,
  View,
} from "react-native";
import { useRowFilled } from "@/components/list/ListItem";
import { useInSettingsPage } from "@/components/settings/SettingsLook";
import { isSettingsLook, NeonBoard } from "@/constants/Colors";
import { glowChip } from "@/constants/neon";
import { useAccent } from "@/utils/atoms/pageAccent";

const TRACK_W = 44;
const TRACK_H = 26;
const KNOB = 18;
const PAD = 3;
/** The WeaselTV app's Settings switch: a 52×32 rounded track, 26pt knob. */
const SETTINGS_TRACK_W = 52;
const SETTINGS_TRACK_H = 32;
const SETTINGS_KNOB = 26;
const OFF_X = PAD;
const ON_X_DEFAULT = TRACK_W - KNOB - PAD;
const ON_X_SETTINGS = SETTINGS_TRACK_W - SETTINGS_KNOB - PAD;
const SETTINGS_GLOW_CHIP = glowChip(NeonBoard.settings);

const styles = StyleSheet.create({
  disabled: {
    opacity: 0.5,
  },
  trackDefault: {
    width: TRACK_W,
    height: TRACK_H,
    borderRadius: 0,
    justifyContent: "center",
  },
  trackRound: {
    width: SETTINGS_TRACK_W,
    height: SETTINGS_TRACK_H,
    borderRadius: SETTINGS_TRACK_H / 2,
    justifyContent: "center",
  },
  knobDefault: {
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
  },
  knobRound: {
    width: SETTINGS_KNOB,
    height: SETTINGS_KNOB,
    borderRadius: SETTINGS_KNOB / 2,
  },
  knobOff: {
    transform: [{ translateX: OFF_X }],
  },
  knobOnDefault: {
    transform: [{ translateX: ON_X_DEFAULT }],
  },
  knobOnRound: {
    transform: [{ translateX: ON_X_SETTINGS }],
  },
});

const PhoneSettingSwitch: React.FC<SwitchProps> = memo(
  function PhoneSettingSwitch({
    value,
    onValueChange,
    disabled,
    style,
    ...props
  }) {
    const checked = Boolean(value);
    const onFilledRow = useRowFilled();
    const inSettingsPage = useInSettingsPage();
    const explicitAccent = props.trackColor?.true as string | undefined;
    const accent = useAccent(
      explicitAccent ?? (inSettingsPage ? NeonBoard.settings : null),
    );
    const initialValueRef = useRef(checked);
    const animRef = useRef<Animated.Value | null>(null);

    if (!animRef.current && checked !== initialValueRef.current) {
      animRef.current = new Animated.Value(initialValueRef.current ? 1 : 0);
    }

    useEffect(() => {
      const anim = animRef.current;
      if (!anim) return;
      Animated.timing(anim, {
        toValue: checked ? 1 : 0,
        duration: 120,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
    }, [checked]);

    const settingsLook = isSettingsLook(accent);
    // The rounded WeaselTV switch on a Settings page; #227's colours anywhere
    // the Settings accent shows (its sheets).
    const roundTrack = settingsLook && inSettingsPage;
    const onX = roundTrack ? ON_X_SETTINGS : ON_X_DEFAULT;
    const filled = settingsLook && onFilledRow;
    const trackOn = filled ? NeonBoard.switchThumbOn : accent;
    const trackOff = settingsLook ? NeonBoard.switchTrackOff : NeonBoard.line2;
    const knobOn = settingsLook
      ? filled
        ? accent
        : NeonBoard.switchThumbOn
      : NeonBoard.onAccent;
    const knobOff = settingsLook ? NeonBoard.switchThumbOff : NeonBoard.text;
    const knobColor = checked ? knobOn : knobOff;
    const anim = animRef.current;
    // Android's rounded `boxShadow` (`borderRadius: 16`) triggers an expensive
    // BlurMaskFilter + Path.op per ON switch; omit on Android rounded tracks
    // while keeping iOS glow unchanged.
    const showTrackGlow =
      checked && !filled && !(Platform.OS === "android" && roundTrack);

    return (
      <Pressable
        accessibilityRole='switch'
        accessibilityState={{ checked, disabled: !!disabled }}
        disabled={disabled}
        hitSlop={8}
        onPress={() => onValueChange?.(!checked)}
        style={
          disabled
            ? style
              ? [styles.disabled, style as any]
              : styles.disabled
            : (style as any)
        }
      >
        <View
          style={[
            roundTrack ? styles.trackRound : styles.trackDefault,
            { backgroundColor: checked ? trackOn : trackOff },
            showTrackGlow
              ? accent === NeonBoard.settings
                ? SETTINGS_GLOW_CHIP
                : glowChip(accent)
              : null,
          ]}
        >
          {anim ? (
            <Animated.View
              style={[
                roundTrack ? styles.knobRound : styles.knobDefault,
                {
                  backgroundColor: knobColor,
                  transform: [
                    {
                      translateX: anim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [OFF_X, onX],
                      }),
                    },
                  ],
                },
              ]}
            />
          ) : (
            <View
              style={[
                roundTrack ? styles.knobRound : styles.knobDefault,
                checked
                  ? roundTrack
                    ? styles.knobOnRound
                    : styles.knobOnDefault
                  : styles.knobOff,
                { backgroundColor: knobColor },
              ]}
            />
          )}
        </View>
      </Pressable>
    );
  },
);

/**
 * The Neon Board switch: a 44×26 square track (`line2`, `text` knob); on =
 * volt track with a glow and an `onAccent` knob. The knob is the one square
 * exception, drawn round. TV keeps the native Switch.
 *
 * In Settings (`isSettingsLook`) it takes WeaselPlex TV's switch colours: on
 * is the accent track with a `switchThumbOn` knob, off a `switchTrackOff`
 * track with a white knob. On a row showing the solid accent fill, an on
 * switch turns dark with an accent knob so it stays visible. The track is
 * the WeaselTV app's rounded 52×32 one there.
 */
export const SettingSwitch: React.FC<SwitchProps> = memo(
  function SettingSwitch(props) {
    if (Platform.isTV) return <Switch {...props} />;
    return <PhoneSettingSwitch {...props} />;
  },
);
