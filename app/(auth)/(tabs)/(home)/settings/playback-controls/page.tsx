import { useEffect, useState } from "react";
import { InteractionManager, Platform } from "react-native";
import { GestureControls } from "@/components/settings/GestureControls";
import { MediaToggles } from "@/components/settings/MediaToggles";
import { MpvBufferSettings } from "@/components/settings/MpvBufferSettings";
import { MpvVoSettings } from "@/components/settings/MpvVoSettings";
import { PlaybackControlsSettings } from "@/components/settings/PlaybackControlsSettings";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";
import { VideoPlayerSelector } from "@/components/settings/VideoPlayerSelector";
import { useNavTimingStage } from "@/utils/navTiming";

const IS_ANDROID_PHONE = Platform.OS === "android" && !Platform.isTV;

/**
 * Settings → Playback & controls, laid out as the WeaselTV app's Settings:
 * a yellow section label and a rounded panel per section, each section
 * label bringing its own top space.
 */
export default function PlaybackControlsPage() {
  useNavTimingStage("settings-playback", "page", "content", true);
  useNavTimingStage("settings-playback", "page", "full", true);
  const [showBelowFold, setShowBelowFold] = useState(() => Platform.isTV);

  useEffect(() => {
    if (showBelowFold) return;
    if (Platform.OS === "android") {
      let cancelled = false;
      const task = InteractionManager.runAfterInteractions(() => {
        if (!cancelled) setShowBelowFold(true);
      });
      return () => {
        cancelled = true;
        task.cancel();
      };
    }
    const raf = requestAnimationFrame(() => setShowBelowFold(true));
    return () => cancelAnimationFrame(raf);
  }, [showBelowFold]);

  return (
    <SettingsScrollPage>
      <VideoPlayerSelector />
      <MediaToggles />
      <GestureControls showExtended={!IS_ANDROID_PHONE || showBelowFold} />
      {showBelowFold && (
        <>
          <PlaybackControlsSettings />
          <MpvBufferSettings />
          {Platform.OS === "android" && <MpvVoSettings />}
        </>
      )}
    </SettingsScrollPage>
  );
}
