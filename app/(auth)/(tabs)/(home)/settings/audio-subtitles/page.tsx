import { AudioToggles } from "@/components/settings/AudioToggles";
import { MediaProvider } from "@/components/settings/MediaContext";
import { MpvSubtitleSettings } from "@/components/settings/MpvSubtitleSettings";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";
import { SubtitleToggles } from "@/components/settings/SubtitleToggles";
import { useDismissKeyboardOnLeave } from "@/hooks/useDismissKeyboardOnLeave";

export default function AudioSubtitlesPage() {
  useDismissKeyboardOnLeave();

  return (
    <SettingsScrollPage>
      <MediaProvider>
        <AudioToggles />
        <SubtitleToggles />
        <MpvSubtitleSettings />
      </MediaProvider>
    </SettingsScrollPage>
  );
}
