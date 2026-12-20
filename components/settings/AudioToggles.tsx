import { useAtomValue } from "jotai";
import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { AudioTranscodeMode, pluginSettingsAtom } from "@/utils/atoms/settings";
import { ORIGINAL_LANGUAGE } from "@/utils/jellyfin/serverVersion";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";
import { DropdownTrigger, PlatformDropdown } from "../PlatformDropdown";
import { useMedia } from "./MediaContext";
import { SettingsNote } from "./SettingsLook";

const AUDIO_TRANSCODE_MODE_KEYS: Record<AudioTranscodeMode, string> = {
  [AudioTranscodeMode.Auto]: "home.settings.audio.transcode_mode.auto",
  [AudioTranscodeMode.ForceStereo]: "home.settings.audio.transcode_mode.stereo",
  [AudioTranscodeMode.Allow51]: "home.settings.audio.transcode_mode.5_1",
  [AudioTranscodeMode.AllowAll]:
    "home.settings.audio.transcode_mode.passthrough",
};

interface Props extends ViewProps {}

export const AudioToggles: React.FC<Props> = memo(function AudioToggles({
  ...props
}) {
  const isTv = Platform.isTV;

  const media = useMedia();
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const { settings, supportsOriginalAudioLanguage, updateSettings, isReady } =
    media;
  const cultures = media.cultures;
  const { t } = useTranslation();

  const getAudioLanguageGroups = useCallback(() => {
    const options = [
      {
        type: "radio" as const,
        label: t("home.settings.audio.none"),
        value: "none",
        selected: !settings?.defaultAudioLanguage,
        onPress: () => updateSettings({ defaultAudioLanguage: null }),
      },
      ...(supportsOriginalAudioLanguage
        ? [
            {
              type: "radio" as const,
              label: t("home.settings.audio.original_language"),
              value: ORIGINAL_LANGUAGE,
              selected:
                settings?.defaultAudioLanguage?.ThreeLetterISOLanguageName ===
                ORIGINAL_LANGUAGE,
              onPress: () =>
                updateSettings({
                  defaultAudioLanguage: {
                    ThreeLetterISOLanguageName: ORIGINAL_LANGUAGE,
                  },
                }),
            },
          ]
        : []),
      ...(cultures?.map((culture) => ({
        type: "radio" as const,
        label:
          culture.DisplayName ||
          culture.ThreeLetterISOLanguageName ||
          "Unknown",
        value:
          culture.ThreeLetterISOLanguageName ||
          culture.DisplayName ||
          "unknown",
        selected:
          culture.ThreeLetterISOLanguageName ===
          settings?.defaultAudioLanguage?.ThreeLetterISOLanguageName,
        onPress: () => updateSettings({ defaultAudioLanguage: culture }),
      })) || []),
    ];

    return [
      {
        options,
      },
    ];
  }, [
    cultures,
    settings?.defaultAudioLanguage,
    supportsOriginalAudioLanguage,
    t,
    updateSettings,
  ]);

  // Derived from the stored value rather than from the option list, so it stays
  // accurate while the cultures query is still loading.
  const audioLanguageLabel = useMemo(() => {
    const language = settings?.defaultAudioLanguage;
    if (language?.ThreeLetterISOLanguageName === ORIGINAL_LANGUAGE)
      return t("home.settings.audio.original_language");
    if (!language) return t("home.settings.audio.none");
    return (
      language.DisplayName ||
      language.ThreeLetterISOLanguageName ||
      t("home.settings.audio.none")
    );
  }, [settings?.defaultAudioLanguage, t]);

  // Same condition as the TV control: MediaContext discards a locked write, so
  // an active selector here would look functional while doing nothing.
  const canChangeAudioLanguage =
    isReady &&
    !pluginSettings?.defaultAudioLanguage?.locked &&
    !pluginSettings?.playDefaultAudioTrack?.locked;

  const audioTranscodeModeLabel = t(
    AUDIO_TRANSCODE_MODE_KEYS[
      settings?.audioTranscodeMode || AudioTranscodeMode.Auto
    ],
  );

  const getAudioTranscodeModeGroups = useCallback(
    () => [
      {
        options: [
          {
            type: "radio" as const,
            label: t("home.settings.audio.transcode_mode.auto"),
            value: AudioTranscodeMode.Auto,
            selected:
              settings?.audioTranscodeMode === AudioTranscodeMode.Auto ||
              !settings?.audioTranscodeMode,
            onPress: () =>
              updateSettings({ audioTranscodeMode: AudioTranscodeMode.Auto }),
          },
          {
            type: "radio" as const,
            label: t("home.settings.audio.transcode_mode.stereo"),
            value: AudioTranscodeMode.ForceStereo,
            selected:
              settings?.audioTranscodeMode === AudioTranscodeMode.ForceStereo,
            onPress: () =>
              updateSettings({
                audioTranscodeMode: AudioTranscodeMode.ForceStereo,
              }),
          },
          {
            type: "radio" as const,
            label: t("home.settings.audio.transcode_mode.5_1"),
            value: AudioTranscodeMode.Allow51,
            selected:
              settings?.audioTranscodeMode === AudioTranscodeMode.Allow51,
            onPress: () =>
              updateSettings({
                audioTranscodeMode: AudioTranscodeMode.Allow51,
              }),
          },
          {
            type: "radio" as const,
            label: t("home.settings.audio.transcode_mode.passthrough"),
            value: AudioTranscodeMode.AllowAll,
            selected:
              settings?.audioTranscodeMode === AudioTranscodeMode.AllowAll,
            onPress: () =>
              updateSettings({
                audioTranscodeMode: AudioTranscodeMode.AllowAll,
              }),
          },
        ],
      },
    ],
    [settings?.audioTranscodeMode, t, updateSettings],
  );

  if (isTv) return null;
  if (!settings) return null;

  return (
    <View {...props}>
      <ListGroup title={t("home.settings.audio.audio_title")}>
        <ListItem
          stackControlOnCompact
          title={t("home.settings.audio.audio_language")}
          disabled={!canChangeAudioLanguage}
          disabledByAdmin={
            pluginSettings?.defaultAudioLanguage?.locked ||
            pluginSettings?.playDefaultAudioTrack?.locked
          }
        >
          {/* The option list needs the cultures and the server version gate;
              show the stored value but stay inert until they resolved. Use the
              virtualized sheet presentation for the 200+ culture list so iOS
              never mounts 200+ SwiftUI menu buttons eagerly on page open. */}
          {canChangeAudioLanguage ? (
            <PlatformDropdown
              getGroups={getAudioLanguageGroups}
              presentation='sheet'
              triggerLabel={audioLanguageLabel}
              triggerDisabled={!canChangeAudioLanguage}
              title={t("home.settings.audio.language")}
            />
          ) : (
            <DropdownTrigger
              value={audioLanguageLabel}
              disabled={!canChangeAudioLanguage}
            />
          )}
        </ListItem>
        <ListItem
          stackControlOnCompact
          title={t("home.settings.audio.transcode_mode.title")}
        >
          <PlatformDropdown
            getGroups={getAudioTranscodeModeGroups}
            triggerLabel={audioTranscodeModeLabel}
            title={t("home.settings.audio.transcode_mode.title")}
          />
        </ListItem>
        <ListItem
          title={t("home.settings.audio.remember_track")}
          subtitle={t("home.settings.audio.remember_track_hint")}
          disabled={pluginSettings?.rememberAudioSelections?.locked}
        >
          <SettingSwitch
            value={settings.rememberAudioSelections}
            disabled={pluginSettings?.rememberAudioSelections?.locked}
            onValueChange={(value) =>
              updateSettings({ rememberAudioSelections: value })
            }
          />
        </ListItem>
      </ListGroup>
      <SettingsNote>
        {t("home.settings.audio.audio_hint")}{" "}
        {t("home.settings.audio.transcode_mode.note")}
      </SettingsNote>
    </View>
  );
});
