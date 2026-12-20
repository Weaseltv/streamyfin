import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { Text } from "@/components/common/Text";
import {
  SettingsCard,
  SettingsSectionLabel,
} from "@/components/settings/SettingsLook";
import { NeonBoard } from "@/constants/Colors";
import { glow } from "@/constants/neon";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { serverHost } from "@/utils/serverHost";

const INK = NeonBoard.settings;

/*
 * Inline sizes below are the mockup's divided by 1.2: `Text` draws inline
 * `fontSize` / `lineHeight` 1.2x larger (INLINE_TEXT_SCALE), and `Type` has no
 * variant at these sizes.
 */
/** Mockup 17/21: "Signed in as", "Server". */
const CAPTION = { fontSize: 14, lineHeight: 17.5 } as const;
/** Mockup 30/36 700: the user's name. */
const NAME = { fontSize: 25, lineHeight: 30, fontWeight: "700" } as const;
/** Mockup 24/30 700: the server host. */
const HOST = { fontSize: 20, lineHeight: 25, fontWeight: "700" } as const;
/**
 * The WEASELPLEX wordmark in Audiowide, as the app's other wordmarks
 * (`BrandLockup`, the login screen); the app bundles no Barlow Condensed.
 * Audiowide is wider, so it is set smaller than the mockup's 26: 18 drawn.
 */
const WORDMARK = { fontSize: 15, lineHeight: 18, letterSpacing: 0.5 } as const;

/** The yellow CONNECTED pill: a dark dot and dark tracked capitals. */
const ConnectedPill: React.FC<{ label: string }> = ({ label }) => (
  <View
    style={[
      {
        flexDirection: "row",
        alignItems: "center",
        flexShrink: 0,
        gap: 9,
        height: 34,
        paddingHorizontal: 16,
        borderRadius: 17,
        backgroundColor: INK,
      },
      glow(INK, 14, 0.45),
    ]}
  >
    <View
      style={{
        width: 9,
        height: 9,
        borderRadius: 5,
        backgroundColor: NeonBoard.onAccent,
      }}
    />
    <Text
      variant='settingsHeading'
      accent={NeonBoard.onAccent}
      allowFontScaling={false}
      style={{ letterSpacing: 2.4 }}
    >
      {label}
    </Text>
  </View>
);

/**
 * STATUS: the bright yellow card of the WeaselTV app's Settings. The
 * CONNECTED pill and the wordmark, then who is signed in and to which server.
 */
export const SettingsStatusCard: React.FC<ViewProps> = (props) => {
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const host = serverHost(api?.basePath) || api?.basePath;

  return (
    <View {...props}>
      <SettingsSectionLabel title={t("home.settings.status.title")} />
      <SettingsCard
        bright
        style={{ paddingTop: 18, paddingHorizontal: 18, paddingBottom: 20 }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <ConnectedPill label={t("home.settings.status.connected")} />
          <Text
            variant='display'
            allowFontScaling={false}
            accessibilityLabel='WeaselPlex'
            numberOfLines={1}
            ellipsizeMode='tail'
            adjustsFontSizeToFit={Platform.OS === "ios"}
            minimumFontScale={0.6}
            style={[WORDMARK, { flexShrink: 1, textAlign: "right" }]}
          >
            WEASEL
            <Text
              variant='display'
              allowFontScaling={false}
              accent={NeonBoard.volt}
              style={WORDMARK}
            >
              PLEX
            </Text>
          </Text>
        </View>

        <Text muted style={[CAPTION, { marginTop: 22 }]}>
          {t("home.settings.status.signed_in_as")}
        </Text>
        <Text style={[NAME, { marginTop: 4 }]}>{user?.Name}</Text>

        <View
          style={{
            height: 1,
            backgroundColor: NeonBoard.settingsDivider,
            marginTop: 18,
            marginBottom: 16,
          }}
        />

        <Text muted style={CAPTION}>
          {t("home.settings.user_info.server")}
        </Text>
        <Text
          numberOfLines={1}
          ellipsizeMode='tail'
          adjustsFontSizeToFit={Platform.OS === "ios"}
          minimumFontScale={0.7}
          style={[HOST, { marginTop: 4 }]}
        >
          {host}
        </Text>
      </SettingsCard>
    </View>
  );
};
