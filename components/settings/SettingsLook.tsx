import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import {
  createContext,
  type PropsWithChildren,
  type ReactNode,
  useContext,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  type ScrollViewProps,
  type StyleProp,
  type TextStyle,
  View,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { FontFace, glow, rgba, textGlow } from "@/constants/neon";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";

/*
 * The WeaselTV app's Settings look on WeaselPlex phones (owner, 2026-12-03:
 * "match the WeaselTV mobile app's settings page"; approved mockups at
 * claude.ai/artifact/XNJDs9a1BC3TjWdD4wRDb4). The pieces every Settings page
 * shares: the heading, section labels, rounded yellow-bordered panels, icon
 * tiles and the two big buttons. `ListGroup` and `ListItem` draw the panel and
 * its rows themselves when they carry the Settings accent (`isSettingsLook`).
 */

const INK = NeonBoard.settings;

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

/** Side padding of a Settings page: the panels sit this far from the screen edge. */
export const SETTINGS_PAGE_PADDING = 20;
/** Space above each section label. */
export const SETTINGS_SECTION_GAP = 28;
export const SETTINGS_PANEL_RADIUS = 18;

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
}

/**
 * The heading of every Settings page, as in the WeaselTV app: a yellow back
 * link naming the page it returns to, the Audiowide title in white with a
 * soft yellow glow and the WeaselPlex mascot at the right, over a 4pt glowing
 * yellow rule. A 240pt yellow wash fades down from the top of the screen
 * behind it. Used as the stack header of every Settings screen
 * (`settingsScreenOptions`).
 */
export const SettingsHeading: React.FC<HeadingProps> = ({
  title,
  backLabel,
  onBack,
  subpage = false,
  actions,
}) => {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const backText = backLabel || t("common.back");
  return (
    <View style={{ backgroundColor: NeonBoard.settingsStage }}>
      <LinearGradient
        pointerEvents='none'
        colors={[rgba(INK, 0.055), rgba(INK, 0)]}
        style={{ position: "absolute", left: 0, right: 0, top: 0, height: 240 }}
      />
      <View
        style={{
          paddingTop: insets.top + 6,
          paddingHorizontal: SETTINGS_PAGE_PADDING,
          paddingBottom: 18,
          gap: 14,
        }}
      >
        {onBack || actions ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              minHeight: 44,
              gap: 12,
            }}
          >
            {onBack ? (
              <Pressable
                onPress={onBack}
                accessibilityRole='button'
                accessibilityLabel={backText}
                hitSlop={8}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  alignSelf: "flex-start",
                  minHeight: 44,
                  gap: 4,
                  marginLeft: -4,
                }}
              >
                <Ionicons name='chevron-back' size={24} color={INK} />
                <Text variant='settingsBack' accent={INK} numberOfLines={1}>
                  {backText}
                </Text>
              </Pressable>
            ) : (
              <View />
            )}
            {actions ? (
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                {actions}
              </View>
            ) : null}
          </View>
        ) : null}
        <View
          style={{ flexDirection: "row", alignItems: "center", minHeight: 36 }}
        >
          <Text
            variant='pageTitle'
            accessibilityRole='header'
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            style={[
              { flex: 1, marginRight: 16 },
              subpage ? { letterSpacing: 1.1 } : null,
              textGlow(INK, 12, 0.35),
            ]}
          >
            {title}
          </Text>
          <Image
            source={require("@/assets/images/weaselplex-mascot.png")}
            style={{ width: 34, height: 34 }}
            contentFit='contain'
            accessibilityIgnoresInvertColors
          />
        </View>
      </View>
      <View style={[{ height: 4, backgroundColor: INK }, glow(INK, 16, 0.5)]} />
    </View>
  );
};

/** A section label: small tracked yellow capitals above a panel. */
export const SettingsSectionLabel: React.FC<{
  title: string;
  /** Text at the right of the label (Storage: "204 GB of 255 GB used"). */
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
}> = ({ title, trailing, style }) => (
  <View
    style={[
      {
        flexDirection: "row",
        alignItems: "baseline",
        justifyContent: "space-between",
        gap: 12,
        paddingTop: SETTINGS_SECTION_GAP,
        paddingHorizontal: 5,
        paddingBottom: 12,
      },
      style,
    ]}
  >
    <Text variant='settingsHeading' accent={INK} accessibilityRole='header'>
      {title}
    </Text>
    {typeof trailing === "string" ? (
      <Text variant='meta' muted style={{ flexShrink: 1 }}>
        {trailing}
      </Text>
    ) : (
      trailing
    )}
  </View>
);

/**
 * A rounded Settings panel. `bright` is the Status card's full-strength
 * yellow border with a soft glow; the rest take the 50 % border.
 */
export const SettingsCard: React.FC<
  PropsWithChildren<ViewProps & { bright?: boolean }>
> = ({ bright = false, style, children, ...props }) => (
  <View
    {...props}
    style={[
      {
        backgroundColor: NeonBoard.settingsPanel,
        borderRadius: SETTINGS_PANEL_RADIUS,
        borderWidth: bright ? 1.5 : 1,
        borderColor: bright ? INK : NeonBoard.settingsBorder,
        overflow: bright ? "visible" : "hidden",
      },
      bright ? glow(INK, 14, 0.22) : null,
      style,
    ]}
  >
    {children}
  </View>
);

/** The 1pt yellow line between rows inside a panel. */
export const SettingsDivider: React.FC<{ inset?: number }> = ({
  inset = 0,
}) => (
  <View
    style={{
      height: 1,
      marginLeft: inset,
      backgroundColor: NeonBoard.settingsDivider,
    }}
  />
);

/** The 32pt icon tile at the start of a Settings row (yellow; red for a destructive row). */
export const SettingsIconTile: React.FC<{
  icon: keyof typeof Ionicons.glyphMap;
  color?: string;
}> = ({ icon, color = INK }) => (
  <View
    style={{
      width: 32,
      height: 32,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: rgba(color, 0.45),
      backgroundColor: rgba(color, 0.12),
      alignItems: "center",
      justifyContent: "center",
    }}
  >
    <Ionicons name={icon} size={19} color={color} />
  </View>
);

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
}> = ({
  label,
  icon,
  onPress,
  disabled,
  chevron = true,
  loading = false,
  accessibilityHint,
}) => (
  <Pressable
    onPress={onPress}
    disabled={disabled || loading}
    accessibilityRole='button'
    accessibilityLabel={label}
    accessibilityHint={accessibilityHint}
    accessibilityState={{ disabled: !!disabled, busy: loading }}
    style={({ pressed }) => [
      {
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        minHeight: 56,
        paddingHorizontal: 18,
        borderRadius: 14,
        backgroundColor: INK,
        opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
      },
      glow(INK, 18, 0.4),
    ]}
  >
    {icon ? (
      <Ionicons name={icon} size={24} color={NeonBoard.onAccent} />
    ) : null}
    <Text
      variant='settingsButton'
      accent={NeonBoard.onAccent}
      style={{ flex: 1 }}
    >
      {label}
    </Text>
    {loading ? (
      <ActivityIndicator color={NeonBoard.onAccent} />
    ) : chevron ? (
      <Ionicons name='chevron-forward' size={22} color={NeonBoard.onAccent} />
    ) : null}
  </Pressable>
);

/**
 * A destructive action on its own, as WeaselTV's "Disconnect this phone": a
 * dark red panel with a red border and centred red text.
 */
export const SettingsDangerButton: React.FC<{
  label: string;
  onPress?: () => void;
  disabled?: boolean;
}> = ({ label, onPress, disabled }) => (
  <Pressable
    onPress={onPress}
    disabled={disabled}
    accessibilityRole='button'
    accessibilityLabel={label}
    style={({ pressed }) => ({
      minHeight: 58,
      borderRadius: SETTINGS_PANEL_RADIUS,
      borderWidth: 1.5,
      borderColor: rgba(NeonBoard.red, 0.65),
      backgroundColor: "#160D0E",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 16,
      opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
    })}
  >
    <Text variant='settingsDanger' accent={NeonBoard.red}>
      {label}
    </Text>
  </Pressable>
);

/**
 * The scrolling body of a Settings page: the dark Settings stage with the
 * panels 20pt from the screen edges. Each section label brings its own top
 * space, so the first one sits 28pt under the heading's rule.
 */
export const SettingsScrollPage: React.FC<
  PropsWithChildren<ScrollViewProps>
> = ({ children, contentContainerStyle, style, ...props }) => {
  const insets = useSafeAreaInsets();
  // A Settings page is yellow however it was opened (Watchlists opens the
  // Streamystats page directly). The controls don't wait for this focus
  // effect: they take the yellow from the first frame (`settingsAwareAccent`).
  useSetPageAccent(INK);
  return (
    <ScrollView
      contentInsetAdjustmentBehavior='automatic'
      {...props}
      style={[{ flex: 1, backgroundColor: NeonBoard.settingsStage }, style]}
      contentContainerStyle={[
        {
          paddingLeft: insets.left + SETTINGS_PAGE_PADDING,
          paddingRight: insets.right + SETTINGS_PAGE_PADDING,
          paddingBottom: insets.bottom + 36,
        },
        contentContainerStyle,
      ]}
    >
      <SettingsPageContext.Provider value={true}>
        {children}
      </SettingsPageContext.Provider>
    </ScrollView>
  );
};

/** Grey note text under a panel (the Video player explanation). */
export const SettingsNote: React.FC<PropsWithChildren> = ({ children }) => (
  <Text variant='meta' muted style={{ paddingHorizontal: 5, paddingTop: 12 }}>
    {children}
  </Text>
);
