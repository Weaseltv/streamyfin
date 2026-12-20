import type React from "react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View, type ViewProps } from "react-native";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import { SettingsNote } from "@/components/settings/SettingsLook";
import {
  getActiveVideoPlayer,
  isNativePlayerSupported,
  useSetting,
  useUpdateSettings,
  VideoPlayer,
} from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

// Labeled Native vs Classic, not "MPV": both players run the same MPV
// engine, the choice is only which controls layer renders. The mpv/exoplayer
// keys stay reserved for the Android TV selector, where they really do name
// engines.
const PLAYER_OPTIONS: { key: string; value: VideoPlayer }[] = [
  { key: "home.settings.video_player.native", value: VideoPlayer.Native },
  { key: "home.settings.video_player.classic", value: VideoPlayer.MPV },
];

const VideoPlayerSelectorContent: React.FC<ViewProps> = ({ ...props }) => {
  const videoPlayer = useSetting("videoPlayer");
  const nativeVideoPlayerTV = useSetting("nativeVideoPlayerTV");
  const updateSettings = useUpdateSettings();
  const { t } = useTranslation();

  // Display the EFFECTIVE choice: an unset preference resolves to Native
  // on iPhone, so the row never shows a stale "MPV" for users who never
  // picked anything.
  const activePlayer = getActiveVideoPlayer({
    videoPlayer,
    nativeVideoPlayerTV,
  });

  const getPlayerOptionGroups = useCallback(
    () => [
      {
        options: PLAYER_OPTIONS.map((option) => ({
          type: "radio" as const,
          label: t(option.key),
          value: option.value,
          selected: option.value === activePlayer,
          onPress: () => updateSettings({ videoPlayer: option.value }),
        })),
      },
    ],
    [activePlayer, t, updateSettings],
  );

  const currentPlayerLabel = useMemo(() => {
    const option = PLAYER_OPTIONS.find((o) => o.value === activePlayer);
    return option ? t(option.key) : t("home.settings.video_player.classic");
  }, [activePlayer, t]);

  // The row keeps its picker beside the label ("Video player … Native
  // (Default) ⌄" on one line); it only stacks for enlarged system text.
  // The explanation sits in grey under the panel.
  return (
    <View {...props}>
      <ListGroup title={t("home.settings.video_player.title")}>
        <ListItem
          stackControlOnCompact
          title={t("home.settings.video_player.title")}
        >
          <PlatformDropdown
            getGroups={getPlayerOptionGroups}
            triggerLabel={currentPlayerLabel}
            title={t("home.settings.video_player.title")}
          />
        </ListItem>
      </ListGroup>
      <SettingsNote>{t("home.settings.video_player.native_note")}</SettingsNote>
    </View>
  );
};

/**
 * Lets iPhone users choose between the fully-native iOS player (the
 * default) and the MPV-based player. Renders nothing on platforms where
 * the native player doesn't ship: Android phones always use the Classic
 * (MPV) player, so "Native (Default)" and the iOS note only ever show on
 * iPhone and iPad, where Native really is the default.
 */
export const VideoPlayerSelector: React.FC<ViewProps> = (props) => {
  if (!isNativePlayerSupported) return null;
  return <VideoPlayerSelectorContent {...props} />;
};
