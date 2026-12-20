import type { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRoute } from "expo-router";
import i18next from "i18next";
import {
  createContext,
  memo,
  type PropsWithChildren,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewProps,
  type StyleProp,
  StyleSheet,
  type TextStyle,
  View,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FastIonicons } from "@/components/common/FastIcon";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { FontFace, glow, rgba, textGlow } from "@/constants/neon";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import {
  CustomHeaderRightSlot,
  type HeaderRightRenderer,
  useCustomHeaderRight,
} from "@/utils/customHeaderSlot";

/*
 * The WeaselTV app's Settings look on WeaselPlex phones (owner, 2026-12-03:
 * "match the WeaselTV mobile app's settings page"; approved mockups at
 * claude.ai/artifact/XNJDs9a1BC3TjWdD4wRDb4). The pieces every Settings page
 * shares: the heading, section labels, rounded yellow-bordered panels, icon
 * tiles and the two big buttons. `ListGroup` and `ListItem` draw the panel and
 * its rows themselves when they carry the Settings accent (`isSettingsLook`).
 */

const INK = NeonBoard.settings;
const MASCOT_SOURCE = require("@/assets/images/weaselplex-mascot.png");
const HEADING_WASH_COLORS: [string, string] = [rgba(INK, 0.055), rgba(INK, 0)];
const HEADING_TITLE_GLOW = textGlow(INK, 12, 0.35);
const HEADING_RULE_GLOW = glow(INK, 16, 0.5);
const BRIGHT_CARD_GLOW = glow(INK, 14, 0.22);
const PRIMARY_BUTTON_GLOW = glow(INK, 18, 0.4);
const DEFAULT_TILE_BORDER = rgba(INK, 0.45);
const DEFAULT_TILE_BG = rgba(INK, 0.12);
const DANGER_BORDER_COLOR = rgba(NeonBoard.red, 0.65);

/** Side padding of a Settings page: the panels sit this far from the screen edge. */
export const SETTINGS_PAGE_PADDING = 20;
/** Space above each section label. */
export const SETTINGS_SECTION_GAP = 28;
export const SETTINGS_PANEL_RADIUS = 18;

const styles = StyleSheet.create({
  headingRoot: {
    backgroundColor: NeonBoard.settingsStage,
  },
  headingWash: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    height: 240,
  },
  headingBody: {
    paddingHorizontal: SETTINGS_PAGE_PADDING,
    paddingBottom: 18,
    gap: 14,
  },
  headingNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    gap: 12,
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    minHeight: 44,
    gap: 4,
    marginLeft: -4,
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 36,
  },
  titleText: {
    flex: 1,
    marginRight: 16,
  },
  subpageTitle: {
    letterSpacing: 1.1,
  },
  mascot: {
    width: 34,
    height: 34,
  },
  headingRule: {
    height: 4,
    backgroundColor: INK,
  },
  sectionLabel: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: SETTINGS_SECTION_GAP,
    paddingHorizontal: 5,
    paddingBottom: 12,
  },
  sectionTrailing: {
    flexShrink: 1,
  },
  cardBase: {
    backgroundColor: NeonBoard.settingsPanel,
    borderRadius: SETTINGS_PANEL_RADIUS,
    borderWidth: 1,
    borderColor: NeonBoard.settingsBorder,
    overflow: "hidden",
  },
  cardBright: {
    backgroundColor: NeonBoard.settingsPanel,
    borderRadius: SETTINGS_PANEL_RADIUS,
    borderWidth: 1.5,
    borderColor: INK,
    overflow: "visible",
  },
  divider: {
    height: 1,
    backgroundColor: NeonBoard.settingsDivider,
  },
  iconTileBase: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  iconTileDefault: {
    borderColor: DEFAULT_TILE_BORDER,
    backgroundColor: DEFAULT_TILE_BG,
  },
  primaryButtonBase: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 56,
    paddingHorizontal: 18,
    borderRadius: 14,
    backgroundColor: INK,
  },
  primaryButtonLabel: {
    flex: 1,
  },
  dangerButtonBase: {
    minHeight: 58,
    borderRadius: SETTINGS_PANEL_RADIUS,
    borderWidth: 1.5,
    borderColor: DANGER_BORDER_COLOR,
    backgroundColor: "#160D0E",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  scrollPage: {
    flex: 1,
    backgroundColor: NeonBoard.settingsStage,
  },
  note: {
    paddingHorizontal: 5,
    paddingTop: 12,
  },
});

/**
 * True inside a Settings page body (`SettingsScrollPage`). `ListGroup`,
 * `ListItem`, `DropdownTrigger`, `SettingSwitch` and `Input` take the WeaselTV
 * layout only there, so a screen that merely inherits the yellow page accent
 * (the login screen after logging out from Settings) keeps its own look.
 */
const SettingsPageContext = createContext(false);
export const useInSettingsPage = () => useContext(SettingsPageContext);

/**
 * The accent a control draws in: [explicit] when given, the Settings yellow
 * on a Settings page (from the first frame, whichever screen opened it), else
 * [pageAccent].
 */
export const settingsAwareAccent = (
  inSettingsPage: boolean,
  explicit: string | null | undefined,
  pageAccent: string,
): string => explicit ?? (inSettingsPage ? INK : pageAccent);

/** A text field in a Settings panel: stage fill, yellow border (full while typing), radius 10. */
export const settingsFieldStyle = (focused: boolean): TextStyle => ({
  minHeight: 48,
  paddingHorizontal: 14,
  paddingVertical: 12,
  backgroundColor: NeonBoard.settingsStage,
  borderWidth: 1,
  borderColor: focused ? INK : NeonBoard.settingsBorder,
  borderRadius: 10,
  color: NeonBoard.text,
  ...FontFace.bodyMedium,
  fontSize: 17,
});

interface HeadingProps {
  title: string;
  /** The page Back returns to ("Home", "Settings", …); "Back" when it has no title. */
  backLabel?: string;
  /** No back link without it. */
  onBack?: () => void;
  /** Sub-pages set the title a step smaller. */
  subpage?: boolean;
  /** Header actions (a screen's `headerRight`), at the right of the back link's row. */
  actions?: ReactNode;
  /** Optional route key override for isolated `CustomHeaderRightSlot` subscriptions. */
  routeKey?: string;
  /** Optional `headerRight` renderer passed as fallback to `CustomHeaderRightSlot`. */
  headerRight?: HeaderRightRenderer;
  canGoBack?: boolean;
}

const SettingsHeadingRightOnlyRow = memo(function SettingsHeadingRightOnlyRow({
  routeKey,
  canGoBack,
  fallback,
}: {
  routeKey: string;
  canGoBack: boolean;
  fallback?: HeaderRightRenderer;
}) {
  const renderer = useCustomHeaderRight(routeKey) ?? fallback;
  if (!renderer) return null;
  return (
    <View style={styles.headingNavRow}>
      <View />
      <View style={styles.actionsRow}>
        {renderer({ tintColor: INK, canGoBack })}
      </View>
    </View>
  );
});

const StaticHeadingWash = memo(function StaticHeadingWash() {
  return (
    <LinearGradient
      pointerEvents='none'
      colors={HEADING_WASH_COLORS}
      style={styles.headingWash}
    />
  );
});

const AndroidDeferredHeadingWash = memo(function AndroidDeferredHeadingWash() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  if (!visible) return null;
  return (
    <LinearGradient
      pointerEvents='none'
      colors={HEADING_WASH_COLORS}
      style={styles.headingWash}
    />
  );
});

const SettingsHeadingWash =
  Platform.OS === "android" ? AndroidDeferredHeadingWash : StaticHeadingWash;

const StaticHeadingRule = memo(function StaticHeadingRule() {
  return <View style={[styles.headingRule, HEADING_RULE_GLOW]} />;
});

const AndroidDeferredHeadingRule = memo(function AndroidDeferredHeadingRule() {
  const [glowEnabled, setGlowEnabled] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setGlowEnabled(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <View
      style={
        glowEnabled
          ? [styles.headingRule, HEADING_RULE_GLOW]
          : styles.headingRule
      }
    />
  );
});

const SettingsHeadingRule =
  Platform.OS === "android" ? AndroidDeferredHeadingRule : StaticHeadingRule;

type SettingsHeadingInnerProps = Omit<HeadingProps, "routeKey"> & {
  resolvedRouteKey: string;
};

const SettingsHeadingInner = memo(function SettingsHeadingInner({
  title,
  backLabel,
  onBack,
  subpage = false,
  actions,
  resolvedRouteKey,
  headerRight,
  canGoBack,
}: SettingsHeadingInnerProps) {
  const insets = useSafeAreaInsets();
  const resolvedCanGoBack = canGoBack ?? Boolean(onBack);
  const fallbackRenderer = useMemo<HeaderRightRenderer | undefined>(
    () => headerRight ?? (actions ? () => actions : undefined),
    [headerRight, actions],
  );
  const backText = backLabel || i18next.t("common.back");
  return (
    <View style={styles.headingRoot}>
      <SettingsHeadingWash />
      <View style={[styles.headingBody, { paddingTop: insets.top + 6 }]}>
        {onBack ? (
          <View style={styles.headingNavRow}>
            <Pressable
              onPress={onBack}
              accessibilityRole='button'
              accessibilityLabel={backText}
              hitSlop={8}
              style={styles.backButton}
            >
              <FastIonicons name='chevron-back' size={24} color={INK} />
              <Text variant='settingsBack' accent={INK} numberOfLines={1}>
                {backText}
              </Text>
            </Pressable>
            <View style={styles.actionsRow}>
              <CustomHeaderRightSlot
                routeKey={resolvedRouteKey}
                tintColor={INK}
                canGoBack={resolvedCanGoBack}
                fallback={fallbackRenderer}
              />
            </View>
          </View>
        ) : (
          <SettingsHeadingRightOnlyRow
            routeKey={resolvedRouteKey}
            canGoBack={resolvedCanGoBack}
            fallback={fallbackRenderer}
          />
        )}
        <View style={styles.titleRow}>
          <Text
            variant='pageTitle'
            accessibilityRole='header'
            numberOfLines={1}
            ellipsizeMode='tail'
            adjustsFontSizeToFit={Platform.OS === "ios"}
            minimumFontScale={0.6}
            style={[
              styles.titleText,
              subpage ? styles.subpageTitle : null,
              HEADING_TITLE_GLOW,
            ]}
          >
            {title}
          </Text>
          <Image
            source={MASCOT_SOURCE}
            style={styles.mascot}
            resizeMode='contain'
            fadeDuration={0}
            accessibilityIgnoresInvertColors
          />
        </View>
      </View>
      <SettingsHeadingRule />
    </View>
  );
});

const SettingsHeadingWithRoute = memo(function SettingsHeadingWithRoute(
  props: Omit<HeadingProps, "routeKey">,
) {
  const route = useRoute();
  return <SettingsHeadingInner {...props} resolvedRouteKey={route.key} />;
});

/**
 * The heading of every Settings page, as in the WeaselTV app: a yellow back
 * link naming the page it returns to, the Audiowide title in white with a
 * soft yellow glow and the WeaselPlex mascot at the right, over a 4pt glowing
 * yellow rule. A 240pt yellow wash fades down from the top of the screen
 * behind it. Used as the stack header of every Settings screen
 * (`settingsScreenOptions`).
 */
export const SettingsHeading: React.FC<HeadingProps> = memo(
  function SettingsHeading({ routeKey, ...rest }) {
    if (routeKey !== undefined) {
      return <SettingsHeadingInner {...rest} resolvedRouteKey={routeKey} />;
    }
    return <SettingsHeadingWithRoute {...rest} />;
  },
);

/** A section label: small tracked yellow capitals above a panel. */
export const SettingsSectionLabel: React.FC<{
  title: string;
  /** Text at the right of the label (Storage: "204 GB of 255 GB used"). */
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
}> = memo(function SettingsSectionLabel({ title, trailing, style }) {
  return (
    <View style={[styles.sectionLabel, style]}>
      <Text variant='settingsHeading' accent={INK} accessibilityRole='header'>
        {title}
      </Text>
      {typeof trailing === "string" ? (
        <Text variant='meta' muted style={styles.sectionTrailing}>
          {trailing}
        </Text>
      ) : (
        trailing
      )}
    </View>
  );
});

/**
 * A rounded Settings panel. `bright` is the Status card's full-strength
 * yellow border with a soft glow; the rest take the 50 % border.
 */
export const SettingsCard: React.FC<
  PropsWithChildren<ViewProps & { bright?: boolean }>
> = memo(function SettingsCard({ bright = false, style, children, ...props }) {
  return (
    <View
      {...props}
      style={[
        bright ? styles.cardBright : styles.cardBase,
        bright ? BRIGHT_CARD_GLOW : null,
        style,
      ]}
    >
      {children}
    </View>
  );
});

/** The 1pt yellow line between rows inside a panel. */
export const SettingsDivider: React.FC<{ inset?: number }> = memo(
  function SettingsDivider({ inset = 0 }) {
    return (
      <View
        style={inset ? [styles.divider, { marginLeft: inset }] : styles.divider}
      />
    );
  },
);

/** The 32pt icon tile at the start of a Settings row (yellow; red for a destructive row). */
export const SettingsIconTile: React.FC<{
  icon: keyof typeof Ionicons.glyphMap;
  color?: string;
  style?: StyleProp<ViewStyle>;
}> = memo(function SettingsIconTile({ icon, color = INK, style }) {
  return (
    <View
      style={[
        styles.iconTileBase,
        color === INK
          ? styles.iconTileDefault
          : {
              borderColor: rgba(color, 0.45),
              backgroundColor: rgba(color, 0.12),
            },
        style,
      ]}
    >
      <FastIonicons name={icon} size={19} color={color} />
    </View>
  );
});

/**
 * The big yellow action, as WeaselTV's "Change playlists": filled yellow,
 * dark capitals, an optional leading icon and a trailing chevron.
 */
export const SettingsPrimaryButton: React.FC<{
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  onPress?: () => void;
  disabled?: boolean;
  chevron?: boolean;
  /** Working (signing in…): a spinner in place of the chevron, and no taps. */
  loading?: boolean;
  accessibilityHint?: string;
}> = memo(function SettingsPrimaryButton({
  label,
  icon,
  onPress,
  disabled,
  chevron = true,
  loading = false,
  accessibilityHint,
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, busy: loading }}
      style={({ pressed }) => [
        styles.primaryButtonBase,
        { opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        PRIMARY_BUTTON_GLOW,
      ]}
    >
      {icon ? (
        <FastIonicons name={icon} size={24} color={NeonBoard.onAccent} />
      ) : null}
      <Text
        variant='settingsButton'
        accent={NeonBoard.onAccent}
        style={styles.primaryButtonLabel}
      >
        {label}
      </Text>
      {loading ? (
        <ActivityIndicator color={NeonBoard.onAccent} />
      ) : chevron ? (
        <FastIonicons
          name='chevron-forward'
          size={22}
          color={NeonBoard.onAccent}
        />
      ) : null}
    </Pressable>
  );
});

/**
 * A destructive action on its own, as WeaselTV's "Disconnect this phone": a
 * dark red panel with a red border and centred red text.
 */
export const SettingsDangerButton: React.FC<{
  label: string;
  onPress?: () => void;
  disabled?: boolean;
}> = memo(function SettingsDangerButton({ label, onPress, disabled }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole='button'
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.dangerButtonBase,
        { opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      <Text variant='settingsDanger' accent={NeonBoard.red}>
        {label}
      </Text>
    </Pressable>
  );
});

/**
 * The scrolling body of a Settings page: the dark Settings stage with the
 * panels 20pt from the screen edges. Each section label brings its own top
 * space, so the first one sits 28pt under the heading's rule.
 */
export const SettingsScrollPage: React.FC<PropsWithChildren<ScrollViewProps>> =
  memo(function SettingsScrollPage({
    children,
    contentContainerStyle,
    style,
    ...props
  }) {
    const insets = useSafeAreaInsets();
    // A Settings page is yellow however it was opened (Watchlists opens the
    // Streamystats page directly). The controls don't wait for this focus
    // effect: they take the yellow from the first frame (`settingsAwareAccent`).
    useSetPageAccent(INK);
    const containerStyle = useMemo(
      () => [
        {
          paddingLeft: insets.left + SETTINGS_PAGE_PADDING,
          paddingRight: insets.right + SETTINGS_PAGE_PADDING,
          paddingBottom: insets.bottom + 36,
        },
        contentContainerStyle,
      ],
      [insets.left, insets.right, insets.bottom, contentContainerStyle],
    );
    const scrollStyle = useMemo(
      () => (style ? [styles.scrollPage, style] : styles.scrollPage),
      [style],
    );
    return (
      <ScrollView
        contentInsetAdjustmentBehavior='automatic'
        {...props}
        style={scrollStyle}
        contentContainerStyle={containerStyle}
      >
        <SettingsPageContext.Provider value={true}>
          {children}
        </SettingsPageContext.Provider>
      </ScrollView>
    );
  });

/** Grey note text under a panel (the Video player explanation). */
export const SettingsNote: React.FC<PropsWithChildren> = memo(
  function SettingsNote({ children }) {
    return (
      <Text variant='meta' muted style={styles.note}>
        {children}
      </Text>
    );
  },
);
