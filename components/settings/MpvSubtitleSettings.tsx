import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { Stepper } from "@/components/inputs/Stepper";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";
import { DropdownTrigger, PlatformDropdown } from "../PlatformDropdown";
import { useMedia } from "./MediaContext";
import { SettingsNote } from "./SettingsLook";

interface Props extends ViewProps {}

/**
 * A former stepper's values as a picker list: `min` to `max` in `step`s, plus
 * the current value when it falls between them (the player's size menu can
 * set 0.25x, which the 0.1 steps miss), so the current value is always listed.
 */
export const steppedValues = (
  min: number,
  max: number,
  step: number,
  current: number,
): number[] => {
  const values: number[] = [];
  const count = Math.round((max - min) / step);
  for (let i = 0; i <= count; i++)
    values.push(Math.round((min + i * step) * 1000) / 1000);
  if (!values.some((value) => sameValue(value, current))) {
    values.push(current);
    values.sort((a, b) => a - b);
  }
  return values;
};

export const sameValue = (a: number, b: number) => Math.abs(a - b) < 0.0001;

const MARGIN_Y = { min: 0, max: 100, step: 5 };
const BACKGROUND_OPACITY = { min: 10, max: 100, step: 5 };

type AlignX = "left" | "center" | "right";
type AlignY = "top" | "center" | "bottom";

export const MpvSubtitleSettings: React.FC<Props> = ({ ...props }) => {
  const isTv = Platform.isTV;
  const media = useMedia();
  const { settings, updateSettings } = media;
  const { t } = useTranslation();

  const alignXOptions: AlignX[] = ["left", "center", "right"];
  const alignYOptions: AlignY[] = ["top", "center", "bottom"];

  const alignXLabels: Record<AlignX, string> = {
    left: t("home.settings.subtitles.align.left"),
    center: t("home.settings.subtitles.align.center"),
    right: t("home.settings.subtitles.align.right"),
  };

  const alignYLabels: Record<AlignY, string> = {
    top: t("home.settings.subtitles.align.top"),
    center: t("home.settings.subtitles.align.center"),
    bottom: t("home.settings.subtitles.align.bottom"),
  };

  const alignXOptionGroups = useMemo(() => {
    const options = alignXOptions.map((align) => ({
      type: "radio" as const,
      label: alignXLabels[align],
      value: align,
      selected: align === (settings?.mpvSubtitleAlignX ?? "center"),
      onPress: () => updateSettings({ mpvSubtitleAlignX: align }),
    }));
    return [{ options }];
  }, [settings?.mpvSubtitleAlignX, updateSettings]);

  const alignYOptionGroups = useMemo(() => {
    const options = alignYOptions.map((align) => ({
      type: "radio" as const,
      label: alignYLabels[align],
      value: align,
      selected: align === (settings?.mpvSubtitleAlignY ?? "bottom"),
      onPress: () => updateSettings({ mpvSubtitleAlignY: align }),
    }));
    return [{ options }];
  }, [settings?.mpvSubtitleAlignY, updateSettings]);

  const marginY = settings?.mpvSubtitleMarginY ?? 0;
  const marginYOptionGroups = useMemo(() => {
    const options = steppedValues(
      MARGIN_Y.min,
      MARGIN_Y.max,
      MARGIN_Y.step,
      marginY,
    ).map((value) => ({
      type: "radio" as const,
      label: String(value),
      value: String(value),
      selected: sameValue(value, marginY),
      onPress: () => updateSettings({ mpvSubtitleMarginY: value }),
    }));
    return [{ options }];
  }, [marginY, updateSettings]);

  const backgroundOpacity = settings?.mpvSubtitleBackgroundOpacity ?? 75;
  const backgroundOpacityOptionGroups = useMemo(() => {
    const options = steppedValues(
      BACKGROUND_OPACITY.min,
      BACKGROUND_OPACITY.max,
      BACKGROUND_OPACITY.step,
      backgroundOpacity,
    ).map((value) => ({
      type: "radio" as const,
      label: `${value}%`,
      value: String(value),
      selected: sameValue(value, backgroundOpacity),
      onPress: () => updateSettings({ mpvSubtitleBackgroundOpacity: value }),
    }));
    return [{ options }];
  }, [backgroundOpacity, updateSettings]);

  if (!settings) return null;

  return (
    <View {...props}>
      <ListGroup title={t("home.settings.subtitles.mpv_settings_title")}>
        {!isTv && (
          <>
            <ListItem
              stackControlOnCompact
              title={t("home.settings.subtitles.mpv_subtitle_margin_y")}
            >
              <PlatformDropdown
                groups={marginYOptionGroups}
                trigger={<DropdownTrigger value={String(marginY)} />}
                title={t("home.settings.subtitles.mpv_subtitle_margin_y")}
              />
            </ListItem>

            <ListItem
              stackControlOnCompact
              title={t("home.settings.subtitles.mpv_subtitle_align_x")}
            >
              <PlatformDropdown
                groups={alignXOptionGroups}
                trigger={
                  <DropdownTrigger
                    value={
                      alignXLabels[settings?.mpvSubtitleAlignX ?? "center"]
                    }
                  />
                }
                title={t("home.settings.subtitles.mpv_subtitle_align_x")}
              />
            </ListItem>

            <ListItem
              stackControlOnCompact
              title={t("home.settings.subtitles.mpv_subtitle_align_y")}
            >
              <PlatformDropdown
                groups={alignYOptionGroups}
                trigger={
                  <DropdownTrigger
                    value={
                      alignYLabels[settings?.mpvSubtitleAlignY ?? "bottom"]
                    }
                  />
                }
                title={t("home.settings.subtitles.mpv_subtitle_align_y")}
              />
            </ListItem>
          </>
        )}

        <ListItem
          title={t("home.settings.subtitles.opaque_background")}
          subtitle={
            isTv
              ? undefined
              : t("home.settings.subtitles.opaque_background_hint")
          }
        >
          <SettingSwitch
            value={settings.mpvSubtitleBackgroundEnabled ?? false}
            onValueChange={(value) =>
              updateSettings({ mpvSubtitleBackgroundEnabled: value })
            }
          />
        </ListItem>

        {settings.mpvSubtitleBackgroundEnabled && (
          <ListItem
            stackControlOnCompact={!isTv}
            title={t("home.settings.subtitles.background_opacity")}
          >
            {isTv ? (
              <Stepper
                value={backgroundOpacity}
                step={BACKGROUND_OPACITY.step}
                min={BACKGROUND_OPACITY.min}
                max={BACKGROUND_OPACITY.max}
                appendValue='%'
                onUpdate={(value) =>
                  updateSettings({ mpvSubtitleBackgroundOpacity: value })
                }
              />
            ) : (
              <PlatformDropdown
                groups={backgroundOpacityOptionGroups}
                trigger={<DropdownTrigger value={`${backgroundOpacity}%`} />}
                title={t("home.settings.subtitles.background_opacity")}
              />
            )}
          </ListItem>
        )}
      </ListGroup>
      <SettingsNote>
        {t("home.settings.subtitles.mpv_settings_description")}
      </SettingsNote>
    </View>
  );
};
