import type React from "react";
import { useEffect, useRef } from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  Switch,
  type SwitchProps,
  View,
} from "react-native";
import { useRowFilled } from "@/components/list/ListItem";
import {
  settingsAwareAccent,
  useInSettingsPage,
} from "@/components/settings/SettingsLook";
import { isSettingsLook, NeonBoard } from "@/constants/Colors";
import { glowChip } from "@/constants/neon";
import { usePageAccent } from "@/utils/atoms/pageAccent";

const TRACK_W = 44;
const TRACK_H = 26;
const KNOB = 18;
const PAD = 3;
/** The WeaselTV app's Settings switch: a 52×32 rounded track, 26pt knob. */
const SETTINGS_TRACK_W = 52;
const SETTINGS_TRACK_H = 32;
const SETTINGS_KNOB = 26;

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
export const SettingSwitch: React.FC<SwitchProps> = ({
  value,
  onValueChange,
  disabled,
  style,
  ...props
}) => {
  const pageAccent = usePageAccent();
  const onFilledRow = useRowFilled();
  const inSettingsPage = useInSettingsPage();
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;
  const didMount = useRef(false);

  useEffect(() => {
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
    Animated.timing(anim, {
      toValue: value ? 1 : 0,
      duration: 120,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [value, anim]);

  if (Platform.isTV)
    return (
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        style={style}
        {...props}
      />
    );

  const accent = settingsAwareAccent(
    inSettingsPage,
    props.trackColor?.true as string | undefined,
    pageAccent,
  );
  const settingsLook = isSettingsLook(accent);
  // The rounded WeaselTV switch on a Settings page; #227's colours anywhere
  // the Settings accent shows (its sheets).
  const roundTrack = settingsLook && inSettingsPage;
  const trackW = roundTrack ? SETTINGS_TRACK_W : TRACK_W;
  const trackH = roundTrack ? SETTINGS_TRACK_H : TRACK_H;
  const knob = roundTrack ? SETTINGS_KNOB : KNOB;
  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [PAD, trackW - knob - PAD],
  });
  const filled = settingsLook && onFilledRow;
  const trackOn = filled ? NeonBoard.switchThumbOn : accent;
  const trackOff = settingsLook ? NeonBoard.switchTrackOff : NeonBoard.line2;
  const knobOn = settingsLook
    ? filled
      ? accent
      : NeonBoard.switchThumbOn
    : NeonBoard.onAccent;
  const knobOff = settingsLook ? NeonBoard.switchThumbOff : NeonBoard.text;

  return (
    <Pressable
      accessibilityRole='switch'
      accessibilityState={{ checked: !!value, disabled: !!disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onValueChange?.(!value)}
      style={[{ opacity: disabled ? 0.5 : 1 }, style as any]}
    >
      <View
        style={[
          {
            width: trackW,
            height: trackH,
            borderRadius: roundTrack ? trackH / 2 : 0,
            justifyContent: "center",
            backgroundColor: value ? trackOn : trackOff,
          },
          value && !filled ? glowChip(accent) : null,
        ]}
      >
        <Animated.View
          style={{
            width: knob,
            height: knob,
            borderRadius: knob / 2,
            backgroundColor: value ? knobOn : knobOff,
            transform: [{ translateX }],
          }}
        />
      </View>
    </Pressable>
  );
};
