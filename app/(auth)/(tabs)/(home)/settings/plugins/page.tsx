import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { toast } from "sonner-native";
import { PluginSettings } from "@/components/settings/PluginSettings";
import {
  SettingsCard,
  SettingsNote,
  SettingsPrimaryButton,
  SettingsScrollPage,
  SettingsSectionLabel,
} from "@/components/settings/SettingsLook";
import { useSettingsActions } from "@/utils/atoms/settings";

export default function PluginsPage() {
  const { t } = useTranslation();
  const { refreshStreamyfinPluginSettings } = useSettingsActions();

  const handleRefreshFromServer = useCallback(async () => {
    // Returns undefined when the API call fails (handled internally).
    const refreshed = await refreshStreamyfinPluginSettings();
    if (refreshed) {
      toast.success(t("home.settings.plugins.streamystats.toasts.refreshed"));
    } else {
      toast.error(
        t("home.settings.plugins.streamystats.toasts.refresh_failed"),
      );
    }
  }, [refreshStreamyfinPluginSettings, t]);

  return (
    <SettingsScrollPage>
      <PluginSettings />

      {/* Pulls the centralised Streamyfin plugin settings for every plugin,
          so it lives on the plugins index rather than inside Streamystats. */}
      <SettingsSectionLabel
        title={t("home.settings.plugins.server_settings_title")}
      />
      <SettingsCard>
        <View style={{ padding: 14 }}>
          <SettingsPrimaryButton
            icon='refresh'
            label={t("home.settings.plugins.refresh_button")}
            chevron={false}
            onPress={handleRefreshFromServer}
          />
        </View>
      </SettingsCard>
      <SettingsNote>
        {t("home.settings.plugins.refresh_from_server_hint")}
      </SettingsNote>
    </SettingsScrollPage>
  );
}
