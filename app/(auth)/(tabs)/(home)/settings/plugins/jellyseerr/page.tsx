import { JellyseerrSettings } from "@/components/settings/Jellyseerr";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";
import { useDismissKeyboardOnLeave } from "@/hooks/useDismissKeyboardOnLeave";

export default function JellyseerrPluginPage() {
  useDismissKeyboardOnLeave();

  return (
    <SettingsScrollPage>
      <JellyseerrSettings />
    </SettingsScrollPage>
  );
}
