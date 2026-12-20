import { useEffect, useState } from "react";
import { InteractionManager, Platform } from "react-native";
import { AudioToggles } from "@/components/settings/AudioToggles";
import { MediaProvider, useMedia } from "@/components/settings/MediaContext";
import { MpvSubtitleSettings } from "@/components/settings/MpvSubtitleSettings";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";
import { SubtitleToggles } from "@/components/settings/SubtitleToggles";
import { useDismissKeyboardOnLeave } from "@/hooks/useDismissKeyboardOnLeave";
import { useNavTimingStage } from "@/utils/navTiming";

const IS_ANDROID_PHONE = Platform.OS === "android" && !Platform.isTV;

function AudioSubtitlesTimingProbe() {
  const { isReady } = useMedia();
  useNavTimingStage("settings-audio", "page", "content", true);
  useNavTimingStage("settings-audio", "page", "full", isReady);
  return null;
}

export default function AudioSubtitlesPage() {
  useDismissKeyboardOnLeave();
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
      <MediaProvider>
        <AudioSubtitlesTimingProbe />
        <AudioToggles />
        <SubtitleToggles showExtended={!IS_ANDROID_PHONE || showBelowFold} />
        {showBelowFold && <MpvSubtitleSettings />}
      </MediaProvider>
    </SettingsScrollPage>
  );
}
