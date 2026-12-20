import { SubtitlePlaybackMode } from "@jellyfin/sdk/lib/generated-client";
import { useAtomValue } from "jotai";
import { memo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { pluginSettingsAtom } from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";
import { DropdownTrigger, PlatformDropdown } from "../PlatformDropdown";
import { useMedia } from "./MediaContext";
import { sameValue, steppedValues } from "./MpvSubtitleSettings";
import { SettingsNote } from "./SettingsLook";

/** The former stepper's range: 0.1x to 3.0x in 0.1 steps. */
const SUBTITLE_SCALE = { min: 0.1, max: 3.0, step: 0.1 };

const SUBTITLE_MODES: SubtitlePlaybackMode[] = [
  SubtitlePlaybackMode.Default,
  SubtitlePlaybackMode.Smart,
  SubtitlePlaybackMode.OnlyForced,
  SubtitlePlaybackMode.Always,
  SubtitlePlaybackMode.None,
];

const SUBTITLE_MODE_KEYS: Record<SubtitlePlaybackMode, string> = {
  [SubtitlePlaybackMode.Default]: "home.settings.subtitles.modes.Default",
  [SubtitlePlaybackMode.Smart]: "home.settings.subtitles.modes.Smart",
  [SubtitlePlaybackMode.OnlyForced]: "home.settings.subtitles.modes.OnlyForced",
  [SubtitlePlaybackMode.Always]: "home.settings.subtitles.modes.Always",
  [SubtitlePlaybackMode.None]: "home.settings.subtitles.modes.None",
};

/** "1.0x", "0.5x", "1.25x", as the player's size menu writes them. */
const scaleLabel = (scale: number) => {
  const hundredths = Math.round(scale * 100);
  return `${hundredths % 10 === 0 ? scale.toFixed(1) : hundredths / 100}x`;
};

interface Props extends ViewProps {
  /** Mount below-fold switch rows and note when true; defaults to true. */
  showExtended?: boolean;
}

export const SubtitleToggles: React.FC<Props> = memo(function SubtitleToggles({
  showExtended = true,
  ...props
}) {
  const isTv = Platform.isTV;

  const media = useMedia();
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const { settings, updateSettings } = media;
  const cultures = media.cultures;
  const { t } = useTranslation();

  const getSubtitleLanguageGroups = useCallback(() => {
    const options = [
      {
        type: "radio" as const,
        label: t("home.settings.subtitles.none"),
        value: "none",
        selected: !settings?.defaultSubtitleLanguage,
        onPress: () => updateSettings({ defaultSubtitleLanguage: null }),
      },
      ...(cultures?.map((culture) => ({
        type: "radio" as const,
        label: culture.DisplayName || "Unknown",
        value:
          culture.ThreeLetterISOLanguageName ||
          culture.DisplayName ||
          "unknown",
        selected:
          culture.ThreeLetterISOLanguageName ===
          settings?.defaultSubtitleLanguage?.ThreeLetterISOLanguageName,
        onPress: () => updateSettings({ defaultSubtitleLanguage: culture }),
      })) || []),
    ];

    return [
      {
        options,
      },
    ];
  }, [cultures, settings?.defaultSubtitleLanguage, t, updateSettings]);

  const getSubtitleModeGroups = useCallback(() => {
    const options = SUBTITLE_MODES.map((mode) => ({
      type: "radio" as const,
      label: t(SUBTITLE_MODE_KEYS[mode]) || String(mode),
      value: String(mode),
      selected: mode === settings?.subtitleMode,
      onPress: () => updateSettings({ subtitleMode: mode }),
    }));

    return [
      {
        options,
      },
    ];
  }, [settings?.subtitleMode, t, updateSettings]);

  const subtitleScale = settings?.mpvSubtitleScale ?? 1.0;
  const subtitleSizeLocked = pluginSettings?.subtitleSize?.locked;
  const getSubtitleSizeGroups = useCallback(() => {
    const options = steppedValues(
      SUBTITLE_SCALE.min,
      SUBTITLE_SCALE.max,
      SUBTITLE_SCALE.step,
      subtitleScale,
    ).map((value) => ({
      type: "radio" as const,
      label: scaleLabel(value),
      value: String(value),
      selected: sameValue(value, subtitleScale),
      onPress: () => updateSettings({ mpvSubtitleScale: value }),
    }));
    return [{ options }];
  }, [subtitleScale, updateSettings]);
  const subtitleSizeLabel = scaleLabel(subtitleScale);
  const subtitleModeLocked = pluginSettings?.subtitleMode?.locked;
  const subtitleModeLabel =
    (settings?.subtitleMode && t(SUBTITLE_MODE_KEYS[settings.subtitleMode])) ||
    t("home.settings.subtitles.loading");
  const subtitleLanguageLabel =
    settings?.defaultSubtitleLanguage?.DisplayName ||
    t("home.settings.subtitles.none");

  if (isTv) return null;
  if (!settings) return null;

  return (
    <View {...props}>
      <ListGroup title={t("home.settings.subtitles.subtitle_title")}>
        <ListItem
          stackControlOnCompact
          title={t("home.settings.subtitles.subtitle_language")}
        >
          <PlatformDropdown
            getGroups={getSubtitleLanguageGroups}
            presentation='sheet'
            triggerLabel={subtitleLanguageLabel}
            title={t("home.settings.subtitles.language")}
          />
        </ListItem>

        <ListItem
          stackControlOnCompact
          title={t("home.settings.subtitles.subtitle_mode")}
          disabled={subtitleModeLocked}
        >
          {/* A locked choice is discarded on write, so its picker stays shut. */}
          {subtitleModeLocked ? (
            <DropdownTrigger value={subtitleModeLabel} disabled />
          ) : (
            <PlatformDropdown
              getGroups={getSubtitleModeGroups}
              triggerLabel={subtitleModeLabel}
              triggerDisabled={subtitleModeLocked}
              title={t("home.settings.subtitles.subtitle_mode")}
            />
          )}
        </ListItem>

        <ListItem
          stackControlOnCompact
          title={t("home.settings.subtitles.subtitle_size")}
          disabled={subtitleSizeLocked}
        >
          {subtitleSizeLocked ? (
            <DropdownTrigger value={subtitleSizeLabel} disabled />
          ) : (
            <PlatformDropdown
              getGroups={getSubtitleSizeGroups}
              triggerLabel={subtitleSizeLabel}
              triggerDisabled={subtitleSizeLocked}
              title={t("home.settings.subtitles.subtitle_size")}
            />
          )}
        </ListItem>

        {showExtended && (
          <ListItem
            title={t("home.settings.subtitles.remember_track")}
            subtitle={t("home.settings.subtitles.remember_track_hint")}
            disabled={pluginSettings?.rememberSubtitleSelections?.locked}
          >
            <SettingSwitch
              value={settings.rememberSubtitleSelections}
              disabled={pluginSettings?.rememberSubtitleSelections?.locked}
              onValueChange={(value) =>
                updateSettings({ rememberSubtitleSelections: value })
              }
            />
          </ListItem>
        )}

        {showExtended && !Platform.isTV && (
          <ListItem
            title={t("home.settings.subtitles.subtitles_on_mute")}
            subtitle={t("home.settings.subtitles.subtitles_on_mute_hint")}
            disabled={pluginSettings?.subtitlesOnMute?.locked}
          >
            <SettingSwitch
              value={settings.subtitlesOnMute}
              disabled={pluginSettings?.subtitlesOnMute?.locked}
              onValueChange={(value) =>
                updateSettings({ subtitlesOnMute: value })
              }
            />
          </ListItem>
        )}
      </ListGroup>
      {showExtended && (
        <SettingsNote>
          {t("home.settings.subtitles.subtitle_hint")}
        </SettingsNote>
      )}
    </View>
  );
});
