import { useAtomValue } from "jotai";
import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import DisabledSetting from "@/components/settings/DisabledSetting";
import useRouter from "@/hooks/useAppRouter";
import {
  effectiveSettingsAtom,
  pluginSettingsAtom,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { markNavStart } from "@/utils/navTiming";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

/**
 * Settings → Appearance, laid out as the WeaselTV app's Settings: one rounded
 * panel per section (Home page, Downloads on iPhone, Libraries), switch rows
 * with grey subtitles and a navigation row to Hide libraries.
 */
export const AppearanceSettings: React.FC = memo(() => {
  const router = useRouter();
  const settings = useAtomValue(effectiveSettingsAtom);
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const updateSettings = useUpdateSettings();
  const { t } = useTranslation();

  const disabled = useMemo(
    () =>
      pluginSettings?.showCustomMenuLinks?.locked === true &&
      pluginSettings?.hiddenLibraries?.locked === true,
    [pluginSettings],
  );

  const onMergeChange = useCallback(
    (value: boolean) =>
      updateSettings({ mergeNextUpAndContinueWatching: value }),
    [updateSettings],
  );
  const onEpisodeImagesChange = useCallback(
    (value: boolean) => updateSettings({ useEpisodeImagesForNextUp: value }),
    [updateSettings],
  );
  const onHideRemoteChange = useCallback(
    (value: boolean) => updateSettings({ hideRemoteSessionButton: value }),
    [updateSettings],
  );
  const onLiveActivityChange = useCallback(
    (value: boolean) => updateSettings({ showDownloadLiveActivity: value }),
    [updateSettings],
  );
  const onOpenHideLibraries = useCallback(() => {
    markNavStart("settings-hide-libraries", "page");
    router.push("/settings/appearance/hide-libraries/page");
  }, [router]);

  return (
    <DisabledSetting disabled={disabled}>
      <ListGroup title={t("home.settings.appearance.home_page_section")}>
        <ListItem
          title={t("home.settings.appearance.merge_next_up_continue_watching")}
          subtitle={t(
            "home.settings.appearance.merge_next_up_continue_watching_hint",
          )}
        >
          <SettingSwitch
            value={settings.mergeNextUpAndContinueWatching}
            onValueChange={onMergeChange}
          />
        </ListItem>
        <ListItem
          title={t("home.settings.appearance.use_episode_images_next_up")}
          subtitle={t(
            "home.settings.appearance.use_episode_images_next_up_hint",
          )}
        >
          <SettingSwitch
            value={settings.useEpisodeImagesForNextUp}
            onValueChange={onEpisodeImagesChange}
          />
        </ListItem>
        <ListItem
          title={t("home.settings.appearance.hide_remote_session_button")}
          subtitle={t(
            "home.settings.appearance.hide_remote_session_button_hint",
          )}
        >
          <SettingSwitch
            value={settings.hideRemoteSessionButton}
            onValueChange={onHideRemoteChange}
          />
        </ListItem>
      </ListGroup>
      {Platform.OS === "ios" && !Platform.isTV && (
        <ListGroup title={t("home.settings.appearance.downloads_section")}>
          <ListItem
            title={t("home.settings.appearance.download_live_activity")}
            subtitle={t("home.settings.appearance.download_live_activity_hint")}
          >
            <SettingSwitch
              value={settings.showDownloadLiveActivity}
              onValueChange={onLiveActivityChange}
            />
          </ListItem>
        </ListGroup>
      )}
      <ListGroup title={t("home.settings.appearance.libraries_section")}>
        <ListItem
          onPress={onOpenHideLibraries}
          icon='eye-off-outline'
          title={t("home.settings.other.hide_libraries")}
          subtitle={t("home.settings.other.select_libraries_you_want_to_hide")}
          showArrow
        />
      </ListGroup>
    </DisabledSetting>
  );
});
