import { useAtomValue } from "jotai";
import { forwardRef, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, TextInput, type TextInputProps, View } from "react-native";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { MAX_FONT_SCALE } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { jellyseerrUserAtom } from "@/hooks/useJellyseerr";
import { useSetting, useUpdateSettings } from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";
import { settingsFieldStyle } from "./SettingsLook";

/**
 * Settings → Plugins: one panel of navigation rows (icon tile, name, grey
 * status, yellow chevron) and one of the lookups this device makes itself.
 */
export const PluginSettings = () => {
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const searchEngine = useSetting("searchEngine");
  const useKefinTweaks = useSetting("useKefinTweaks");
  const wikidataAwardsEnabled = useSetting("wikidataAwardsEnabled");
  const openSubtitlesEnabled = useSetting("openSubtitlesEnabled");
  const updateSettings = useUpdateSettings();
  const jellyseerrUser = useAtomValue(jellyseerrUserAtom);

  const router = useRouter();

  const { t } = useTranslation();

  const onOff = (on: boolean) =>
    on
      ? t("home.settings.plugins.status_on")
      : t("home.settings.plugins.status_off");

  return (
    <>
      <ListGroup title={t("home.settings.plugins.plugins_title")}>
        <ListItem
          onPress={() => router.push("/settings/plugins/jellyseerr/page")}
          icon='add-circle-outline'
          title='Jellyseerr'
          value={
            jellyseerrUser
              ? t("home.settings.plugins.status_connected")
              : t("home.settings.plugins.status_not_connected")
          }
          showArrow
        />
        <ListItem
          onPress={() => router.push("/settings/plugins/streamystats/page")}
          icon='stats-chart-outline'
          title='Streamystats'
          value={onOff(!!streamyStatsServerUrl)}
          showArrow
        />
        <ListItem
          onPress={() => router.push("/settings/plugins/marlin-search/page")}
          icon='search-outline'
          title='Marlin Search'
          value={onOff(searchEngine === "Marlin")}
          showArrow
        />
        <ListItem
          onPress={() => router.push("/settings/plugins/kefinTweaks/page")}
          icon='bookmark-outline'
          title='KefinTweaks'
          value={onOff(!!useKefinTweaks)}
          showArrow
        />
      </ListGroup>
      {/* Lookups the client makes directly, without going through Jellyfin. */}
      <ListGroup title={t("home.settings.plugins.lookups_title")}>
        <ListItem
          title={t("home.settings.plugins.wikidata_awards")}
          subtitle={t("home.settings.plugins.wikidata_awards_hint")}
        >
          <SettingSwitch
            value={wikidataAwardsEnabled}
            onValueChange={(value) =>
              updateSettings({ wikidataAwardsEnabled: value })
            }
          />
        </ListItem>
        <ListItem
          title={t("home.settings.plugins.opensubtitles_enabled")}
          subtitle={t("home.settings.plugins.opensubtitles_enabled_hint")}
        >
          <SettingSwitch
            value={openSubtitlesEnabled}
            onValueChange={(value) =>
              updateSettings({ openSubtitlesEnabled: value })
            }
          />
        </ListItem>
      </ListGroup>
    </>
  );
};

/*
 * Pieces the plugin pages share: a text field drawn the WeaselTV way inside a
 * Settings panel, and the yellow "Save" action in the Settings heading.
 */

/**
 * A text input inside a Settings panel: the dark stage fill, a 1pt yellow
 * border at 50 % (full yellow while typing), radius 10, white Exo 2 text and
 * a grey placeholder.
 */
export const PluginTextInput = forwardRef<TextInput, TextInputProps>(
  ({ style, onFocus, onBlur, ...props }, ref) => {
    const [focused, setFocused] = useState(false);
    return (
      <TextInput
        ref={ref}
        allowFontScaling
        maxFontSizeMultiplier={MAX_FONT_SCALE}
        placeholderTextColor={NeonBoard.mid}
        selectionColor={NeonBoard.settings}
        cursorColor={NeonBoard.settings}
        {...props}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[settingsFieldStyle(focused), style]}
      />
    );
  },
);
PluginTextInput.displayName = "PluginTextInput";

/**
 * One field inside a Settings panel: the label above (with the red "Disabled
 * by admin" under it when the admin locked the value), then the field and
 * anything that belongs to it (its status line).
 */
export const PluginField: React.FC<{
  label: string;
  locked?: boolean;
  children: ReactNode;
}> = ({ label, locked = false, children }) => {
  const { t } = useTranslation();
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 10 }}>
      <View>
        <Text variant='settingsLabel'>{label}</Text>
        {locked ? (
          <Text variant='meta' accent={NeonBoard.red} style={{ marginTop: 2 }}>
            {t("home.settings.disabled_by_admin")}
          </Text>
        ) : null}
      </View>
      <View style={{ gap: 10, opacity: locked ? 0.5 : 1 }}>{children}</View>
    </View>
  );
};

/**
 * "Save" at the right of the Settings heading's back link: bold yellow text
 * in a 44pt touch target.
 */
export const PluginHeaderSaveButton: React.FC<{
  label: string;
  onPress: () => void;
}> = ({ label, onPress }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole='button'
    accessibilityLabel={label}
    hitSlop={4}
    style={({ pressed }) => ({
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 4,
      marginRight: -4,
      alignItems: "center",
      justifyContent: "center",
      opacity: pressed ? 0.7 : 1,
    })}
  >
    <Text variant='settingsValue' accent={NeonBoard.settings}>
      {label}
    </Text>
  </Pressable>
);
