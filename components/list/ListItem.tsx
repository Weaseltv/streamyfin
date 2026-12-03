import { Ionicons } from "@expo/vector-icons";
import {
  createContext,
  type PropsWithChildren,
  type ReactNode,
  useContext,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Platform,
  Pressable,
  type StyleProp,
  TouchableOpacity,
  useWindowDimensions,
  View,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import {
  SettingsIconTile,
  settingsAwareAccent,
  useInSettingsPage,
} from "@/components/settings/SettingsLook";
import { isSettingsLook, NeonBoard } from "@/constants/Colors";
import { glowFilledRow, glowRule, Sizes } from "@/constants/neon";
import { usePageAccent } from "@/utils/atoms/pageAccent";
import { Text } from "../common/Text";

/**
 * True inside a Settings row while it shows the solid accent fill, so a
 * control in it (the switch) can turn dark and stay visible on the yellow.
 */
const RowFilledContext = createContext(false);
export const useRowFilled = () => useContext(RowFilledContext);

/**
 * Starting a scroll on a row shouldn't flash it yellow: the fill waits this
 * long, and a quick tap still shows it for the press's minimum duration.
 */
const FILL_PRESS_DELAY_MS = 100;

interface Props extends ViewProps {
  title?: string | null | undefined;
  subtitle?: string | null | undefined;
  subtitleColor?: "default" | "red";
  value?: string | null | undefined;
  children?: ReactNode;
  iconAfter?: ReactNode;
  icon?: keyof typeof Ionicons.glyphMap;
  /** Colour for the leading glyph: the section accent (ListGroup passes it). */
  iconTint?: string;
  showArrow?: boolean;
  /** `blue` is the legacy name for the accent; `red` is destructive. */
  textColor?: "default" | "blue" | "red";
  /** A 3pt tally on the leading edge when the row is current or selected. */
  tally?: string | null;
  onPress?: () => void;
  disabled?: boolean;
  disabledByAdmin?: boolean;
  stackControlOnCompact?: boolean;
}

/**
 * A 56 hairline row on the stage: optional 20 glyph in the section accent,
 * title 15/600, value 13 `mid` right, chevron `low`. Rows grow with the
 * font size; the 1pt bottom rule comes from `ListGroup`.
 *
 * In Settings (`isSettingsLook`) a tappable row takes the TV's focused row
 * while it is pressed, or focused from a keyboard or D-pad: solid accent in
 * its glow, with dark text. A phone has no resting selection, so the fill
 * only shows under the finger.
 *
 * On a Settings page (`SettingsScrollPage`) rows are also laid out as in the WeaselTV app: 64pt high, the
 * glyph in a 32pt tile, an Exo 2 500 title, a grey value and a yellow
 * chevron, inside the rounded panel `ListGroup` draws.
 */
export const ListItem: React.FC<PropsWithChildren<Props>> = ({
  title,
  subtitle,
  value,
  iconAfter,
  children,
  showArrow = false,
  icon,
  iconTint,
  textColor = "default",
  tally,
  onPress,
  disabled = false,
  disabledByAdmin = false,
  stackControlOnCompact = false,
  style,
  ...viewProps
}) => {
  const { t } = useTranslation();
  const effectiveSubtitle = disabledByAdmin
    ? t("home.settings.disabled_by_admin")
    : subtitle;
  const isDisabled = disabled || disabledByAdmin;
  const inSettingsPage = useInSettingsPage();
  const pageAccent = settingsAwareAccent(inSettingsPage, null, usePageAccent());
  const accent = iconTint ?? pageAccent;
  const settingsLook = inSettingsPage && isSettingsLook(accent);
  const rowStyle = [
    {
      minHeight: settingsLook ? 64 : Sizes.row,
      paddingVertical: settingsLook ? 12 : 10,
      paddingLeft: settingsLook ? 16 : Sizes.rowLead,
      paddingRight: Sizes.gutter,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      opacity: isDisabled ? 0.5 : 1,
    },
    style,
  ];
  const content = (filled = false) => (
    <ListItemContent
      title={title}
      subtitle={effectiveSubtitle}
      subtitleColor={disabledByAdmin ? "red" : undefined}
      value={value}
      icon={icon}
      iconTint={iconTint}
      textColor={textColor}
      showArrow={showArrow}
      iconAfter={iconAfter}
      tally={tally}
      stackControlOnCompact={stackControlOnCompact}
      filled={filled}
    >
      {children}
    </ListItemContent>
  );
  if (onPress && isSettingsLook(accent))
    return (
      <FilledPressableRow
        {...viewProps}
        accent={accent}
        disabled={isDisabled}
        onPress={onPress}
        style={rowStyle}
        renderContent={content}
      />
    );
  if (onPress)
    return (
      <TouchableOpacity
        disabled={isDisabled}
        onPress={onPress}
        activeOpacity={0.7}
        style={rowStyle}
        {...(viewProps as any)}
      >
        {content()}
      </TouchableOpacity>
    );
  return (
    <View style={rowStyle} {...viewProps}>
      {content()}
    </View>
  );
};

const FilledPressableRow = ({
  accent,
  disabled,
  onPress,
  style,
  renderContent,
  ...viewProps
}: ViewProps & {
  accent: string;
  disabled: boolean;
  onPress: () => void;
  style: StyleProp<ViewStyle>;
  renderContent: (filled: boolean) => ReactNode;
}) => {
  const [focused, setFocused] = useState(false);
  const filledStyle: ViewStyle = {
    backgroundColor: accent,
    borderBottomColor: accent,
    ...glowFilledRow(accent),
  };
  return (
    <Pressable
      // As for the TouchableOpacity row: View's onPressIn/onPressOut event
      // types differ from Pressable's.
      {...(viewProps as any)}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      unstable_pressDelay={FILL_PRESS_DELAY_MS}
      style={({ pressed }) => [style, (pressed || focused) && filledStyle]}
    >
      {({ pressed }) => (
        <RowFilledContext.Provider value={pressed || focused}>
          {renderContent(pressed || focused)}
        </RowFilledContext.Provider>
      )}
    </Pressable>
  );
};

const ListItemContent = ({
  title,
  subtitle,
  subtitleColor,
  textColor,
  icon,
  iconTint,
  value,
  showArrow,
  iconAfter,
  tally,
  children,
  stackControlOnCompact,
  filled = false,
}: Props & { filled?: boolean }) => {
  const { width, fontScale } = useWindowDimensions();
  const inSettingsPage = useInSettingsPage();
  const pageAccent = settingsAwareAccent(inSettingsPage, null, usePageAccent());
  const settingsLook = inSettingsPage && isSettingsLook(iconTint ?? pageAccent);
  // A Settings row keeps its control beside the title (the WeaselTV layout)
  // unless the system text is enlarged.
  const stackControl =
    !Platform.isTV &&
    stackControlOnCompact &&
    ((!settingsLook && width < 400) || fontScale > 1.15);
  // Dark ink on the Settings row's solid accent fill.
  const ink = filled ? NeonBoard.onAccent : undefined;
  const titleColor =
    ink ??
    (textColor === "red"
      ? NeonBoard.red
      : textColor === "blue"
        ? (iconTint ?? pageAccent)
        : NeonBoard.text);
  const glyphColor =
    ink ?? (textColor === "red" ? NeonBoard.red : (iconTint ?? pageAccent));
  return (
    <>
      {tally ? (
        <View
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: Sizes.tally,
              backgroundColor: tally,
            },
            glowRule(tally),
          ]}
        />
      ) : null}
      <View
        style={{
          flexDirection: stackControl ? "column" : "row",
          alignItems: stackControl ? "stretch" : "center",
          width: "100%",
          gap: stackControl ? 8 : 0,
        }}
      >
        {icon && settingsLook && (
          <View style={{ marginRight: 14 }}>
            <SettingsIconTile icon={icon} color={glyphColor} />
          </View>
        )}
        {icon && !settingsLook && (
          <View
            style={{
              width: 24,
              alignItems: "center",
              justifyContent: "center",
              marginRight: 14,
            }}
          >
            <Ionicons name={icon} size={24} color={glyphColor} />
          </View>
        )}
        {/* The label sizes to its content and only shrinks if it alone
            overflows; the value column takes whatever is left. */}
        <View
          style={{
            flex: stackControl || value ? undefined : 1,
            flexShrink: 1,
            minWidth: 0,
          }}
        >
          <Text
            variant={settingsLook ? "settingsLabel" : "rowTitle"}
            style={{ color: titleColor }}
          >
            {title}
          </Text>
          {subtitle && (
            <Text
              variant='meta'
              style={{
                marginTop: 2,
                color:
                  ink ??
                  (subtitleColor === "red" ? NeonBoard.red : NeonBoard.mid),
              }}
            >
              {subtitle}
            </Text>
          )}
        </View>
        {value && (
          // Values here are diagnostics — build string, token, server URL —
          // that are only useful in full, so wrap rather than truncate. The row
          // has a min height, not a fixed one, so it grows to fit.
          <View className='flex-1 items-end pl-3'>
            {/* Not selectable on Android: a selectable TextView lays its text
                out again when drawn, so a value that just fits the measured
                width wraps and its second line is clipped ("1.39 · ba302af"
                showed as "1.39 ·", parity round 2). */}
            <Text
              selectable={Platform.OS !== "android"}
              variant={settingsLook ? "settingsDetail" : "meta"}
              style={[
                settingsLook
                  ? { textAlign: "right", color: NeonBoard.mid }
                  : { fontSize: 13, textAlign: "right" },
                ink ? { color: ink } : null,
              ]}
            >
              {value}
            </Text>
          </View>
        )}
        {children && (
          <View
            style={{
              flexShrink: 0,
              marginLeft: stackControl ? 0 : 12,
              alignSelf: stackControl ? "flex-end" : undefined,
              // Settings: a long picker value ("Follow device orientation")
              // wraps inside 58 % of the row, so the title keeps whole words.
              maxWidth: settingsLook && !stackControl ? "58%" : "100%",
            }}
          >
            {children}
          </View>
        )}
        {showArrow && (
          <View className={children ? "ml-1" : "ml-auto"}>
            <Ionicons
              name='chevron-forward'
              size={settingsLook ? 20 : 22}
              color={
                ink ??
                (textColor === "red"
                  ? NeonBoard.red
                  : settingsLook
                    ? (iconTint ?? pageAccent)
                    : NeonBoard.low)
              }
            />
          </View>
        )}
      </View>
      {iconAfter}
    </>
  );
};
