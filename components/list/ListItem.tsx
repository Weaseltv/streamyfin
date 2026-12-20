import type { Ionicons } from "@expo/vector-icons";
import i18next from "i18next";
import {
  createContext,
  memo,
  type PropsWithChildren,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Dimensions,
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  TouchableOpacity,
  View,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { FastIonicons } from "@/components/common/FastIcon";
import {
  SettingsIconTile,
  useInSettingsPage,
} from "@/components/settings/SettingsLook";
import { isSettingsLook, NeonBoard } from "@/constants/Colors";
import { glowFilledRow, glowRule, Sizes } from "@/constants/neon";
import { useAccent } from "@/utils/atoms/pageAccent";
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
const USE_MANUAL_PRESS_DELAY = Platform.OS === "android" && !Platform.isTV;
const USE_TALLY_GLOW = Platform.OS !== "android";

type WindowMetrics = { width: number; fontScale: number };

let cachedWindowMetrics: WindowMetrics = (() => {
  const { width, fontScale } = Dimensions.get("window");
  return { width, fontScale };
})();
const windowMetricsListeners = new Set<() => void>();
let dimensionsSubscription: { remove: () => void } | null = null;

function subscribeWindowMetrics(listener: () => void): () => void {
  windowMetricsListeners.add(listener);
  if (!dimensionsSubscription) {
    const { width, fontScale } = Dimensions.get("window");
    if (
      width !== cachedWindowMetrics.width ||
      fontScale !== cachedWindowMetrics.fontScale
    ) {
      cachedWindowMetrics = { width, fontScale };
    }
    dimensionsSubscription = Dimensions.addEventListener(
      "change",
      ({ window }) => {
        if (
          window.width !== cachedWindowMetrics.width ||
          window.fontScale !== cachedWindowMetrics.fontScale
        ) {
          cachedWindowMetrics = {
            width: window.width,
            fontScale: window.fontScale,
          };
          for (const cb of windowMetricsListeners) cb();
        }
      },
    );
  }
  return () => {
    windowMetricsListeners.delete(listener);
    if (windowMetricsListeners.size === 0 && dimensionsSubscription) {
      dimensionsSubscription.remove();
      dimensionsSubscription = null;
    }
  };
}

function getWindowMetrics(): WindowMetrics {
  return cachedWindowMetrics;
}

const SETTINGS_FILLED_STYLE: ViewStyle =
  Platform.OS === "android"
    ? {
        backgroundColor: NeonBoard.settings,
        borderBottomColor: NeonBoard.settings,
      }
    : {
        backgroundColor: NeonBoard.settings,
        borderBottomColor: NeonBoard.settings,
        ...glowFilledRow(NeonBoard.settings),
      };

const styles = StyleSheet.create({
  rowBase: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingRight: Sizes.gutter,
  },
  rowDefault: {
    minHeight: Sizes.row,
    paddingVertical: 10,
    paddingLeft: Sizes.rowLead,
  },
  rowSettings: {
    minHeight: 64,
    paddingVertical: 12,
    paddingLeft: 16,
  },
  disabled: {
    opacity: 0.5,
  },
  tally: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: Sizes.tally,
  },
  innerStacked: {
    flexDirection: "column",
    alignItems: "stretch",
    width: "100%",
    gap: 8,
  },
  settingsIconWrap: {
    marginRight: 14,
  },
  defaultIconWrap: {
    width: 24,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
  },
  labelWrapFlex: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  labelWrapAuto: {
    flexShrink: 1,
    minWidth: 0,
  },
  subtitleDefault: {
    marginTop: 2,
    color: NeonBoard.mid,
  },
  subtitleRed: {
    marginTop: 2,
    color: NeonBoard.red,
  },
  subtitleFilled: {
    marginTop: 2,
    color: NeonBoard.onAccent,
  },
  titleDefault: {
    color: NeonBoard.text,
  },
  titleRed: {
    color: NeonBoard.red,
  },
  titleFilled: {
    color: NeonBoard.onAccent,
  },
  titleSettingsAccent: {
    color: NeonBoard.settings,
  },
  valueWrap: {
    flex: 1,
    alignItems: "flex-end",
    paddingLeft: 12,
  },
  valueSettings: {
    textAlign: "right",
    color: NeonBoard.mid,
  },
  valueDefault: {
    fontSize: 13,
    textAlign: "right",
  },
  inkText: {
    color: NeonBoard.onAccent,
  },
  childrenRow: {
    flexShrink: 0,
    marginLeft: 12,
    maxWidth: "100%",
  },
  childrenRowSettings: {
    flexShrink: 0,
    marginLeft: 12,
    maxWidth: "58%",
  },
  childrenStacked: {
    flexShrink: 0,
    marginLeft: 0,
    alignSelf: "flex-end",
    maxWidth: "100%",
  },
  arrowAfterChildren: {
    marginLeft: 4,
  },
  arrowAuto: {
    marginLeft: "auto",
  },
});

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
export const ListItem: React.FC<PropsWithChildren<Props>> = memo(
  function ListItem({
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
  }) {
    const effectiveSubtitle = disabledByAdmin
      ? i18next.t("home.settings.disabled_by_admin")
      : subtitle;
    const isDisabled = disabled || disabledByAdmin;
    const inSettingsPage = useInSettingsPage();
    const accent = useAccent(
      iconTint ?? (inSettingsPage ? NeonBoard.settings : null),
    );
    const settingsLook = inSettingsPage && isSettingsLook(accent);
    const rowStyle: StyleProp<ViewStyle> = [
      styles.rowBase,
      settingsLook ? styles.rowSettings : styles.rowDefault,
      isDisabled ? styles.disabled : null,
      style,
    ];
    if (onPress && isSettingsLook(accent)) {
      const renderContent = (filled = false) => (
        <ListItemContent
          title={title}
          subtitle={effectiveSubtitle}
          subtitleColor={disabledByAdmin ? "red" : undefined}
          value={value}
          icon={icon}
          textColor={textColor}
          showArrow={showArrow}
          iconAfter={iconAfter}
          tally={tally}
          stackControlOnCompact={stackControlOnCompact}
          accent={accent}
          settingsLook={settingsLook}
          filled={filled}
        >
          {children}
        </ListItemContent>
      );
      return (
        <FilledPressableRow
          {...viewProps}
          accent={accent}
          disabled={isDisabled}
          hasChildren={Boolean(children)}
          onPress={onPress}
          style={rowStyle}
          renderContent={renderContent}
        />
      );
    }
    const contentElement = (
      <ListItemContent
        title={title}
        subtitle={effectiveSubtitle}
        subtitleColor={disabledByAdmin ? "red" : undefined}
        value={value}
        icon={icon}
        textColor={textColor}
        showArrow={showArrow}
        iconAfter={iconAfter}
        tally={tally}
        stackControlOnCompact={stackControlOnCompact}
        accent={accent}
        settingsLook={settingsLook}
        filled={false}
      >
        {children}
      </ListItemContent>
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
          {contentElement}
        </TouchableOpacity>
      );
    return (
      <View style={rowStyle} {...viewProps}>
        {contentElement}
      </View>
    );
  },
);

type FilledPressableRowProps = ViewProps & {
  accent: string;
  disabled: boolean;
  hasChildren: boolean;
  onPress: () => void;
  style: StyleProp<ViewStyle>;
  renderContent: (filled: boolean) => ReactNode;
};

const getFilledStyle = (accent: string): ViewStyle =>
  accent === NeonBoard.settings
    ? SETTINGS_FILLED_STYLE
    : Platform.OS === "android"
      ? {
          backgroundColor: accent,
          borderBottomColor: accent,
        }
      : {
          backgroundColor: accent,
          borderBottomColor: accent,
          ...glowFilledRow(accent),
        };

/**
 * Android phone row press handler: delays the yellow press fill by 100ms via
 * a cancelable timer instead of `Pressable`'s `unstable_pressDelay`. That keeps
 * long-press fill and anti-scroll behavior intact while avoiding React Native's
 * synchronous `_activate` + 130ms `_deactivate` double-commit on quick taps
 * right as `StackActions.push` opens a Settings subpage.
 */
const AndroidPhoneFilledPressableRow = ({
  accent,
  disabled,
  hasChildren,
  onPress,
  style,
  renderContent,
  ...viewProps
}: FilledPressableRowProps) => {
  const [pressed, setPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPressTimer = useCallback(() => {
    if (pressTimerRef.current !== null) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearPressTimer, [clearPressTimer]);

  useEffect(() => {
    if (disabled) {
      clearPressTimer();
      setPressed(false);
    }
  }, [disabled, clearPressTimer]);

  const handlePressIn = useCallback(() => {
    clearPressTimer();
    pressTimerRef.current = setTimeout(() => {
      pressTimerRef.current = null;
      setPressed(true);
    }, FILL_PRESS_DELAY_MS);
  }, [clearPressTimer]);

  const handlePressOut = useCallback(() => {
    clearPressTimer();
    setPressed(false);
  }, [clearPressTimer]);

  const handlePress = useCallback(() => {
    clearPressTimer();
    setPressed(false);
    onPress();
  }, [clearPressTimer, onPress]);

  const handleFocus = useCallback(() => setFocused(true), []);
  const handleBlur = useCallback(() => setFocused(false), []);

  const isFilled = pressed || focused;
  const rendered = renderContent(isFilled);

  return (
    <Pressable
      {...(viewProps as any)}
      disabled={disabled}
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onFocus={handleFocus}
      onBlur={handleBlur}
      style={isFilled ? [style, getFilledStyle(accent)] : style}
    >
      {hasChildren ? (
        <RowFilledContext.Provider value={isFilled}>
          {rendered}
        </RowFilledContext.Provider>
      ) : (
        rendered
      )}
    </Pressable>
  );
};

const NativeFilledPressableRow = ({
  accent,
  disabled,
  hasChildren,
  onPress,
  style,
  renderContent,
  ...viewProps
}: FilledPressableRowProps) => {
  const [focused, setFocused] = useState(false);
  const filledStyle = getFilledStyle(accent);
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
      {({ pressed }) => {
        const isFilled = pressed || focused;
        const rendered = renderContent(isFilled);
        return hasChildren ? (
          <RowFilledContext.Provider value={isFilled}>
            {rendered}
          </RowFilledContext.Provider>
        ) : (
          rendered
        );
      }}
    </Pressable>
  );
};

const FilledPressableRow = USE_MANUAL_PRESS_DELAY
  ? AndroidPhoneFilledPressableRow
  : NativeFilledPressableRow;

type ListItemContentProps = Props & {
  accent: string;
  settingsLook: boolean;
  filled?: boolean;
};

const ListItemContentBody = memo(function ListItemContentBody({
  title,
  subtitle,
  subtitleColor,
  textColor,
  icon,
  value,
  showArrow,
  iconAfter,
  tally,
  children,
  stackControl,
  accent,
  settingsLook,
  filled = false,
}: ListItemContentProps & { stackControl: boolean }) {
  // Dark ink on the Settings row's solid accent fill.
  const ink = filled ? NeonBoard.onAccent : undefined;
  const titleStyle = ink
    ? styles.titleFilled
    : textColor === "red"
      ? styles.titleRed
      : textColor === "blue"
        ? accent === NeonBoard.settings
          ? styles.titleSettingsAccent
          : { color: accent }
        : styles.titleDefault;
  const glyphColor = ink ?? (textColor === "red" ? NeonBoard.red : accent);
  const subtitleStyle = ink
    ? styles.subtitleFilled
    : subtitleColor === "red"
      ? styles.subtitleRed
      : styles.subtitleDefault;
  const innerContent = (
    <>
      {icon && settingsLook && (
        <SettingsIconTile
          icon={icon}
          color={glyphColor}
          style={styles.settingsIconWrap}
        />
      )}
      {icon && !settingsLook && (
        <View style={styles.defaultIconWrap}>
          <FastIonicons name={icon} size={24} color={glyphColor} />
        </View>
      )}
      {/* The label sizes to its content and only shrinks if it alone
          overflows; the value column takes whatever is left. */}
      <View
        style={
          stackControl || value ? styles.labelWrapAuto : styles.labelWrapFlex
        }
      >
        <Text
          variant={settingsLook ? "settingsLabel" : "rowTitle"}
          style={titleStyle}
        >
          {title}
        </Text>
        {subtitle && (
          <Text variant='meta' style={subtitleStyle}>
            {subtitle}
          </Text>
        )}
      </View>
      {value && (
        // Values here are diagnostics — build string, token, server URL —
        // that are only useful in full, so wrap rather than truncate. The row
        // has a min height, not a fixed one, so it grows to fit.
        <View style={styles.valueWrap}>
          {/* Not selectable on Android: a selectable TextView lays its text
              out again when drawn, so a value that just fits the measured
              width wraps and its second line is clipped ("1.39 · ba302af"
              showed as "1.39 ·", parity round 2). */}
          <Text
            selectable={Platform.OS !== "android"}
            variant={settingsLook ? "settingsDetail" : "meta"}
            style={[
              settingsLook ? styles.valueSettings : styles.valueDefault,
              ink ? styles.inkText : null,
            ]}
          >
            {value}
          </Text>
        </View>
      )}
      {children && (
        <View
          style={
            stackControl
              ? styles.childrenStacked
              : settingsLook
                ? styles.childrenRowSettings
                : styles.childrenRow
          }
        >
          {children}
        </View>
      )}
      {showArrow && (
        <View style={children ? styles.arrowAfterChildren : styles.arrowAuto}>
          <FastIonicons
            name='chevron-forward'
            size={settingsLook ? 20 : 22}
            color={
              ink ??
              (textColor === "red"
                ? NeonBoard.red
                : settingsLook
                  ? accent
                  : NeonBoard.low)
            }
          />
        </View>
      )}
    </>
  );

  return (
    <>
      {tally ? (
        <View
          style={
            USE_TALLY_GLOW
              ? [styles.tally, { backgroundColor: tally }, glowRule(tally)]
              : [styles.tally, { backgroundColor: tally }]
          }
        />
      ) : null}
      {stackControl ? (
        <View style={styles.innerStacked}>{innerContent}</View>
      ) : (
        innerContent
      )}
      {iconAfter}
    </>
  );
});

const CompactAwareListItemContent = memo(function CompactAwareListItemContent(
  props: ListItemContentProps,
) {
  const { width, fontScale } = useSyncExternalStore(
    subscribeWindowMetrics,
    getWindowMetrics,
    getWindowMetrics,
  );
  // A Settings row keeps its control beside the title (the WeaselTV layout)
  // unless the system text is enlarged.
  const stackControl = (!props.settingsLook && width < 400) || fontScale > 1.15;
  return <ListItemContentBody {...props} stackControl={stackControl} />;
});

const ListItemContent = memo(function ListItemContent(
  props: ListItemContentProps,
) {
  if (!Platform.isTV && props.stackControlOnCompact) {
    return <CompactAwareListItemContent {...props} />;
  }
  return <ListItemContentBody {...props} stackControl={false} />;
});
