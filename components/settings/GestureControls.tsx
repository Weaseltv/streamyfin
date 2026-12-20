import { useAtomValue } from "jotai";
import type React from "react";
import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, type ViewProps } from "react-native";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import { PLAYBACK_SPEEDS } from "@/components/PlaybackSpeedSelector";
import DisabledSetting from "@/components/settings/DisabledSetting";
import {
  effectiveSettingsAtom,
  pluginSettingsAtom,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

interface Props extends ViewProps {
  /** Mount below-fold gesture rows (5–9) when true; defaults to true. */
  showExtended?: boolean;
}

export const GestureControls: React.FC<Props> = memo(function GestureControls({
  showExtended = true,
  ...props
}) {
  const { t } = useTranslation();

  const settings = useAtomValue(effectiveSettingsAtom);
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const updateSettings = useUpdateSettings();

  const disabled = useMemo(
    () =>
      pluginSettings?.enableHorizontalSwipeSkip?.locked === true &&
      pluginSettings?.enableLeftSideBrightnessSwipe?.locked === true &&
      pluginSettings?.enableRightSideVolumeSwipe?.locked === true &&
      pluginSettings?.enableHoldToSpeed?.locked === true &&
      pluginSettings?.holdToSpeedRate?.locked === true &&
      pluginSettings?.enablePinchToZoom?.locked === true &&
      pluginSettings?.enableDoubleTapToSeek?.locked === true &&
      pluginSettings?.hideVolumeSlider?.locked === true &&
      pluginSettings?.hideBrightnessSlider?.locked === true,
    [pluginSettings],
  );

  const getHoldToSpeedRateGroups = useCallback(
    () => [
      {
        options: PLAYBACK_SPEEDS.map((speed) => ({
          type: "radio" as const,
          label: speed.label,
          value: speed.value,
          selected: speed.value === settings.holdToSpeedRate,
          onPress: () => updateSettings({ holdToSpeedRate: speed.value }),
        })),
      },
    ],
    [settings.holdToSpeedRate, updateSettings],
  );

  const holdToSpeedRateLabel =
    PLAYBACK_SPEEDS.find((s) => s.value === settings.holdToSpeedRate)?.label ??
    "2x";

  return (
    <DisabledSetting disabled={disabled} {...props}>
      <ListGroup
        title={t("home.settings.gesture_controls.gesture_controls_title")}
      >
        <ListItem
          title={t("home.settings.gesture_controls.horizontal_swipe_skip")}
          subtitle={t(
            "home.settings.gesture_controls.horizontal_swipe_skip_description",
          )}
          disabled={pluginSettings?.enableHorizontalSwipeSkip?.locked}
        >
          <SettingSwitch
            value={settings.enableHorizontalSwipeSkip}
            disabled={pluginSettings?.enableHorizontalSwipeSkip?.locked}
            onValueChange={(enableHorizontalSwipeSkip) =>
              updateSettings({ enableHorizontalSwipeSkip })
            }
          />
        </ListItem>

        <ListItem
          title={t("home.settings.gesture_controls.left_side_brightness")}
          subtitle={t(
            "home.settings.gesture_controls.left_side_brightness_description",
          )}
          disabled={pluginSettings?.enableLeftSideBrightnessSwipe?.locked}
        >
          <SettingSwitch
            value={settings.enableLeftSideBrightnessSwipe}
            disabled={pluginSettings?.enableLeftSideBrightnessSwipe?.locked}
            onValueChange={(enableLeftSideBrightnessSwipe) =>
              updateSettings({ enableLeftSideBrightnessSwipe })
            }
          />
        </ListItem>

        <ListItem
          title={t("home.settings.gesture_controls.right_side_volume")}
          subtitle={t(
            "home.settings.gesture_controls.right_side_volume_description",
          )}
          disabled={pluginSettings?.enableRightSideVolumeSwipe?.locked}
        >
          <SettingSwitch
            value={settings.enableRightSideVolumeSwipe}
            disabled={pluginSettings?.enableRightSideVolumeSwipe?.locked}
            onValueChange={(enableRightSideVolumeSwipe) =>
              updateSettings({ enableRightSideVolumeSwipe })
            }
          />
        </ListItem>

        {/* Hold-to-speed also exists in the JS player, so it is not
            iOS-only, but it is still a touch gesture with no Siri remote
            equivalent. Each item is gated individually: ListGroup clones
            its children to inject separator styles, which a Fragment
            can't accept. */}
        {!Platform.isTV && (
          <ListItem
            title={t("home.settings.gesture_controls.hold_to_speed")}
            subtitle={t(
              "home.settings.gesture_controls.hold_to_speed_description",
            )}
            disabled={pluginSettings?.enableHoldToSpeed?.locked}
          >
            <SettingSwitch
              value={settings.enableHoldToSpeed}
              disabled={pluginSettings?.enableHoldToSpeed?.locked}
              onValueChange={(enableHoldToSpeed) =>
                updateSettings({ enableHoldToSpeed })
              }
            />
          </ListItem>
        )}

        {showExtended && !Platform.isTV && (
          <DisabledSetting
            disabled={
              !settings.enableHoldToSpeed ||
              pluginSettings?.holdToSpeedRate?.locked === true
            }
            showText={false}
          >
            <ListItem
              stackControlOnCompact
              title={t("home.settings.gesture_controls.hold_to_speed_rate")}
              disabled={pluginSettings?.holdToSpeedRate?.locked}
            >
              <PlatformDropdown
                getGroups={getHoldToSpeedRateGroups}
                triggerLabel={holdToSpeedRateLabel}
                title={t("home.settings.gesture_controls.hold_to_speed_rate")}
              />
            </ListItem>
          </DisabledSetting>
        )}

        {/* Pinch-to-zoom and double-tap-to-seek: the iOS native player and
            the Android phone player. */}
        {showExtended && !Platform.isTV && (
          <ListItem
            title={t("home.settings.gesture_controls.pinch_to_zoom")}
            subtitle={t(
              "home.settings.gesture_controls.pinch_to_zoom_description",
            )}
            disabled={pluginSettings?.enablePinchToZoom?.locked}
          >
            <SettingSwitch
              value={settings.enablePinchToZoom}
              disabled={pluginSettings?.enablePinchToZoom?.locked}
              onValueChange={(enablePinchToZoom) =>
                updateSettings({ enablePinchToZoom })
              }
            />
          </ListItem>
        )}

        {showExtended && !Platform.isTV && (
          <ListItem
            title={t("home.settings.gesture_controls.double_tap_to_seek")}
            subtitle={t(
              "home.settings.gesture_controls.double_tap_to_seek_description",
            )}
            disabled={pluginSettings?.enableDoubleTapToSeek?.locked}
          >
            <SettingSwitch
              value={settings.enableDoubleTapToSeek}
              disabled={pluginSettings?.enableDoubleTapToSeek?.locked}
              onValueChange={(enableDoubleTapToSeek) =>
                updateSettings({ enableDoubleTapToSeek })
              }
            />
          </ListItem>
        )}

        {showExtended && (
          <ListItem
            title={t("home.settings.gesture_controls.hide_volume_slider")}
            subtitle={t(
              "home.settings.gesture_controls.hide_volume_slider_description",
            )}
            disabled={pluginSettings?.hideVolumeSlider?.locked}
          >
            <SettingSwitch
              value={settings.hideVolumeSlider}
              disabled={pluginSettings?.hideVolumeSlider?.locked}
              onValueChange={(hideVolumeSlider) =>
                updateSettings({ hideVolumeSlider })
              }
            />
          </ListItem>
        )}

        {showExtended && (
          <ListItem
            title={t("home.settings.gesture_controls.hide_brightness_slider")}
            subtitle={t(
              "home.settings.gesture_controls.hide_brightness_slider_description",
            )}
            disabled={pluginSettings?.hideBrightnessSlider?.locked}
          >
            <SettingSwitch
              value={settings.hideBrightnessSlider}
              disabled={pluginSettings?.hideBrightnessSlider?.locked}
              onValueChange={(hideBrightnessSlider) =>
                updateSettings({ hideBrightnessSlider })
              }
            />
          </ListItem>
        )}
      </ListGroup>
    </DisabledSetting>
  );
});
