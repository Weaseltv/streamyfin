import type { TFunction } from "i18next";
import { useAtomValue } from "jotai";
import type React from "react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { BITRATES } from "@/components/BitrateSelector";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import { PLAYBACK_SPEEDS } from "@/components/PlaybackSpeedSelector";
import DisabledSetting from "@/components/settings/DisabledSetting";
import * as ScreenOrientation from "@/packages/expo-screen-orientation";
import {
  effectiveSettingsAtom,
  pluginSettingsAtom,
  ScreenOrientationEnum,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

const ORIENTATIONS = [
  ScreenOrientation.OrientationLock.DEFAULT,
  ScreenOrientation.OrientationLock.PORTRAIT_UP,
  ScreenOrientation.OrientationLock.LANDSCAPE,
  ScreenOrientation.OrientationLock.LANDSCAPE_LEFT,
  ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT,
] as const;

const ORIENTATION_TRANSLATIONS = {
  [ScreenOrientation.OrientationLock.DEFAULT]:
    "home.settings.other.orientations.DEFAULT",
  [ScreenOrientation.OrientationLock.PORTRAIT_UP]:
    "home.settings.other.orientations.PORTRAIT_UP",
  [ScreenOrientation.OrientationLock.LANDSCAPE]:
    "home.settings.other.orientations.LANDSCAPE",
  [ScreenOrientation.OrientationLock.LANDSCAPE_LEFT]:
    "home.settings.other.orientations.LANDSCAPE_LEFT",
  [ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT]:
    "home.settings.other.orientations.LANDSCAPE_RIGHT",
} as const;

export const PlaybackControlsSettings: React.FC = () => {
  const settings = useAtomValue(effectiveSettingsAtom);
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const updateSettings = useUpdateSettings();
  const { t } = useTranslation();

  const disabled = useMemo(
    () =>
      pluginSettings?.defaultVideoOrientation?.locked === true &&
      pluginSettings?.safeAreaInControlsEnabled?.locked === true &&
      pluginSettings?.disableHapticFeedback?.locked === true,
    [pluginSettings],
  );

  const getOrientationGroups = useCallback(
    () => [
      {
        options: ORIENTATIONS.map((orientation) => ({
          type: "radio" as const,
          label: t(ScreenOrientationEnum[orientation]),
          value: String(orientation),
          selected: orientation === settings.defaultVideoOrientation,
          onPress: () =>
            updateSettings({ defaultVideoOrientation: orientation }),
        })),
      },
    ],
    [settings.defaultVideoOrientation, t, updateSettings],
  );

  const getBitrateGroups = useCallback(
    () => [
      {
        options: BITRATES.map((bitrate) => ({
          type: "radio" as const,
          label: bitrate.key,
          value: bitrate.key,
          selected: bitrate.key === settings.defaultBitrate?.key,
          onPress: () => updateSettings({ defaultBitrate: bitrate }),
        })),
      },
    ],
    [settings.defaultBitrate?.key, updateSettings],
  );

  const getAutoPlayEpisodeGroups = useCallback(
    () => [
      {
        options: AUTOPLAY_EPISODES_COUNT(t).map((item) => ({
          type: "radio" as const,
          label: item.key,
          value: item.key,
          selected: item.key === settings.maxAutoPlayEpisodeCount?.key,
          onPress: () => updateSettings({ maxAutoPlayEpisodeCount: item }),
        })),
      },
    ],
    [settings.maxAutoPlayEpisodeCount?.key, t, updateSettings],
  );

  const getPlaybackSpeedGroups = useCallback(
    () => [
      {
        options: PLAYBACK_SPEEDS.map((speed) => ({
          type: "radio" as const,
          label: speed.label,
          value: speed.value,
          selected: speed.value === settings.defaultPlaybackSpeed,
          onPress: () => updateSettings({ defaultPlaybackSpeed: speed.value }),
        })),
      },
    ],
    [settings.defaultPlaybackSpeed, updateSettings],
  );

  const orientationLabel =
    t(
      ORIENTATION_TRANSLATIONS[
        settings.defaultVideoOrientation as keyof typeof ORIENTATION_TRANSLATIONS
      ],
    ) || "Unknown Orientation";
  const playbackSpeedLabel =
    PLAYBACK_SPEEDS.find((s) => s.value === settings.defaultPlaybackSpeed)
      ?.label ?? "1x";

  return (
    <DisabledSetting disabled={disabled}>
      <ListGroup title={t("home.settings.other.other_title")}>
        <ListItem
          stackControlOnCompact
          title={t("home.settings.other.video_orientation")}
          disabled={pluginSettings?.defaultVideoOrientation?.locked}
        >
          <PlatformDropdown
            getGroups={getOrientationGroups}
            triggerLabel={orientationLabel}
            title={t("home.settings.other.orientation")}
          />
        </ListItem>

        <ListItem
          title={t("home.settings.other.safe_area_in_controls")}
          disabled={pluginSettings?.safeAreaInControlsEnabled?.locked}
        >
          <SettingSwitch
            value={settings.safeAreaInControlsEnabled}
            disabled={pluginSettings?.safeAreaInControlsEnabled?.locked}
            onValueChange={(value) =>
              updateSettings({ safeAreaInControlsEnabled: value })
            }
          />
        </ListItem>

        <ListItem
          stackControlOnCompact
          title={t("home.settings.other.default_quality")}
          disabled={pluginSettings?.defaultBitrate?.locked}
        >
          <PlatformDropdown
            getGroups={getBitrateGroups}
            triggerLabel={settings.defaultBitrate?.key}
            title={t("home.settings.other.default_quality")}
          />
        </ListItem>

        <ListItem
          stackControlOnCompact
          title={t("home.settings.other.default_playback_speed")}
          disabled={pluginSettings?.defaultPlaybackSpeed?.locked}
        >
          <PlatformDropdown
            getGroups={getPlaybackSpeedGroups}
            triggerLabel={playbackSpeedLabel}
            title={t("home.settings.other.default_playback_speed")}
          />
        </ListItem>

        <ListItem
          title={t("home.settings.other.disable_haptic_feedback")}
          disabled={pluginSettings?.disableHapticFeedback?.locked}
        >
          <SettingSwitch
            value={settings.disableHapticFeedback}
            disabled={pluginSettings?.disableHapticFeedback?.locked}
            onValueChange={(disableHapticFeedback) =>
              updateSettings({ disableHapticFeedback })
            }
          />
        </ListItem>

        <ListItem
          title={t("home.settings.other.resume_dialog")}
          disabled={pluginSettings?.showResumeDialog?.locked}
        >
          <SettingSwitch
            value={settings.showResumeDialog}
            disabled={pluginSettings?.showResumeDialog?.locked}
            onValueChange={(showResumeDialog) =>
              updateSettings({ showResumeDialog })
            }
          />
        </ListItem>

        <ListItem
          title={t("home.settings.other.auto_play_next_episode")}
          disabled={pluginSettings?.autoPlayNextEpisode?.locked}
        >
          <SettingSwitch
            value={settings.autoPlayNextEpisode}
            disabled={pluginSettings?.autoPlayNextEpisode?.locked}
            onValueChange={(autoPlayNextEpisode) =>
              updateSettings({ autoPlayNextEpisode })
            }
          />
        </ListItem>

        <ListItem
          stackControlOnCompact
          title={t("home.settings.other.max_auto_play_episode_count")}
          disabled={
            !settings.autoPlayNextEpisode ||
            pluginSettings?.maxAutoPlayEpisodeCount?.locked
          }
        >
          <PlatformDropdown
            getGroups={getAutoPlayEpisodeGroups}
            triggerLabel={t(settings.maxAutoPlayEpisodeCount.key)}
            title={t("home.settings.other.max_auto_play_episode_count")}
          />
        </ListItem>
      </ListGroup>
    </DisabledSetting>
  );
};

const AUTOPLAY_EPISODES_COUNT = (
  t: TFunction<"translation", undefined>,
): {
  key: string;
  value: number;
}[] => [
  { key: t("home.settings.other.disabled"), value: -1 },
  { key: "1", value: 1 },
  { key: "2", value: 2 },
  { key: "3", value: 3 },
  { key: "4", value: 4 },
  { key: "5", value: 5 },
  { key: "6", value: 6 },
  { key: "7", value: 7 },
];
