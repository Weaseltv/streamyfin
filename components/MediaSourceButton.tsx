import { Feather } from "@expo/vector-icons";
import type {
  BaseItemDto,
  MediaSourceInfo,
  MediaStream,
} from "@jellyfin/sdk/lib/generated-client";
import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { TouchableOpacity, View } from "react-native";
import { Loader } from "@/components/Loader";
import { Sizes } from "@/constants/neon";
import type { ThemeColors } from "@/hooks/useImageColorsReturn";
import { useAccent } from "@/utils/atoms/pageAccent";
import { useSettings } from "@/utils/atoms/settings";
import { rememberSeriesTrackFromRow } from "@/utils/seriesTrackMemory";
import { SUBTITLES_OFF } from "@/utils/subtitles/subtitleIndex";
import { buildAudioMenu, buildSubtitleMenu } from "@/utils/subtitles/trackMenu";
import { BITRATES } from "./BitrateSelector";
import type { SelectedOptions } from "./ItemContent";
import { type OptionGroup, PlatformDropdown } from "./PlatformDropdown";

interface Props extends React.ComponentProps<typeof TouchableOpacity> {
  item?: BaseItemDto | null;
  selectedOptions: SelectedOptions;
  setSelectedOptions: React.Dispatch<
    React.SetStateAction<SelectedOptions | undefined>
  >;
  colors?: ThemeColors;
  /** The item's type colour for the outline. */
  accent?: string;
  /** Replace the square button with any pressable (the option rows). */
  renderTrigger?: (open: () => void) => ReactNode;
  /** Optional controlled sheet open state (used to share one sheet across multiple triggers). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const HIDDEN_TRIGGER = <View style={{ display: "none" }} />;

/**
 * Mounted ONLY when the media options sheet is opened, so title page mount
 * pays zero `buildAudioMenu` / `buildSubtitleMenu` / `PlatformDropdown` cost.
 */
const MediaSourceSheet: React.FC<{
  item?: BaseItemDto | null;
  selectedOptions: SelectedOptions;
  setSelectedOptions: React.Dispatch<
    React.SetStateAction<SelectedOptions | undefined>
  >;
  accent: string;
  onClose: () => void;
}> = ({ item, selectedOptions, setSelectedOptions, accent, onClose }) => {
  const { t } = useTranslation();
  const { settings } = useSettings();

  const getMediaSourceDisplayName = useCallback((source: MediaSourceInfo) => {
    const videoStream = source.MediaStreams?.find((x) => x.Type === "Video");
    if (source.Name) return source.Name;
    if (videoStream?.DisplayTitle) return videoStream.DisplayTitle;
    return `Source ${source.Id}`;
  }, []);

  const trackLabel = useCallback(
    (s: MediaStream) => s.DisplayTitle || `${t("common.track")} ${s.Index}`,
    [t],
  );

  const audioRows = useMemo(
    () =>
      buildAudioMenu(selectedOptions.mediaSource?.MediaStreams, {
        selectedIndex: selectedOptions.audioIndex,
        isTranscoding: Boolean(selectedOptions.mediaSource?.TranscodingUrl),
        formatLabel: trackLabel,
      }),
    [selectedOptions.mediaSource, selectedOptions.audioIndex, trackLabel],
  );

  const subtitleRows = useMemo(
    () =>
      buildSubtitleMenu(selectedOptions.mediaSource?.MediaStreams, {
        selectedIndex: selectedOptions.subtitleIndex ?? SUBTITLES_OFF,
        offLabel: t("common.none"),
        isTranscoding: Boolean(selectedOptions.mediaSource?.TranscodingUrl),
        formatLabel: trackLabel,
      }),
    [selectedOptions.mediaSource, selectedOptions.subtitleIndex, trackLabel, t],
  );

  const optionGroups: OptionGroup[] = useMemo(() => {
    const groups: OptionGroup[] = [];

    // Bitrate group
    groups.push({
      title: t("item_card.quality"),
      options: BITRATES.map((bitrate) => ({
        type: "radio" as const,
        label: bitrate.key,
        value: bitrate,
        selected: bitrate.value === selectedOptions.bitrate?.value,
        onPress: () =>
          setSelectedOptions((prev) => prev && { ...prev, bitrate }),
      })),
    });

    // Media Source group (only if multiple sources)
    if (item?.MediaSources && item.MediaSources.length > 1) {
      groups.push({
        title: t("item_card.video"),
        options: item.MediaSources.map((source) => ({
          type: "radio" as const,
          label: getMediaSourceDisplayName(source),
          value: source,
          selected: source.Id === selectedOptions.mediaSource?.Id,
          onPress: () =>
            setSelectedOptions(
              (prev) => prev && { ...prev, mediaSource: source },
            ),
        })),
      });
    }

    // A pick here is as deliberate as one made inside the player, so it feeds
    // the per-series memory the same way — otherwise the next episode comes
    // back on the server's default track.
    if (audioRows.length > 0) {
      groups.push({
        title: t("item_card.audio"),
        options: audioRows.map((row) => ({
          type: "radio" as const,
          label: row.label,
          value: row.index,
          selected: row.selected,
          onPress: () => {
            setSelectedOptions(
              (prev) => prev && { ...prev, audioIndex: row.index },
            );
            rememberSeriesTrackFromRow({
              item,
              kind: "audio",
              row,
              settings,
            });
          },
        })),
      });
    }

    if (subtitleRows.some((r) => r.kind === "server")) {
      const [noneOption, ...subtitleOptions] = subtitleRows.map((row) => ({
        type: "radio" as const,
        label: row.label,
        value: row.index,
        selected: row.selected,
        onPress: () => {
          setSelectedOptions(
            (prev) => prev && { ...prev, subtitleIndex: row.index },
          );
          rememberSeriesTrackFromRow({
            item,
            kind: "subtitle",
            row,
            settings,
          });
        },
      }));

      groups.push({
        title: t("item_card.subtitles.label"),
        options: [noneOption, ...subtitleOptions],
      });
    }

    return groups;
  }, [
    item,
    selectedOptions,
    audioRows,
    subtitleRows,
    getMediaSourceDisplayName,
    t,
    setSelectedOptions,
    settings,
  ]);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) onClose();
    },
    [onClose],
  );

  return (
    <PlatformDropdown
      groups={optionGroups}
      trigger={HIDDEN_TRIGGER}
      title={t("item_card.media_options")}
      accent={accent}
      open={true}
      onOpenChange={handleOpenChange}
      // The item page scrolls under a parallax header. The native SwiftUI
      // menu hosts this trigger inside SwiftUI, and after the menu dismissed
      // the hosted copy was left drifting with the scroll until the next full
      // layout pass. The sheet keeps the trigger in React Native and matches
      // what Android already shows here.
      presentation='sheet'
      bottomSheetConfig={{
        enablePanDownToClose: true,
      }}
    />
  );
};

export const MediaSourceButton: React.FC<Props> = ({
  item,
  selectedOptions,
  setSelectedOptions,
  accent: accentProp,
  renderTrigger,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
}: Props) => {
  const accent = useAccent(accentProp);
  const { t } = useTranslation();
  const [internalOpen, setInternalOpen] = useState(false);

  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : internalOpen;

  const openSheet = useCallback(() => {
    if (!isControlled) setInternalOpen(true);
    controlledOnOpenChange?.(true);
  }, [isControlled, controlledOnOpenChange]);

  const closeSheet = useCallback(() => {
    if (!isControlled) setInternalOpen(false);
    controlledOnOpenChange?.(false);
  }, [isControlled, controlledOnOpenChange]);

  const trigger = renderTrigger ? (
    renderTrigger(openSheet)
  ) : (
    <TouchableOpacity
      disabled={!item}
      onPress={openSheet}
      accessibilityLabel={t("item_card.media_options")}
      style={{
        width: Sizes.button,
        height: Sizes.button,
        borderWidth: 1,
        borderColor: accent,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {!item ? (
        <Loader color={accent} />
      ) : (
        <Feather name='sliders' size={20} color={accent} />
      )}
    </TouchableOpacity>
  );

  return (
    <>
      {trigger}
      {isOpen ? (
        <MediaSourceSheet
          item={item}
          selectedOptions={selectedOptions}
          setSelectedOptions={setSelectedOptions}
          accent={accent}
          onClose={closeSheet}
        />
      ) : null}
    </>
  );
};
