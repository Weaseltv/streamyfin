import { AppearanceSettings } from "@/components/settings/AppearanceSettings";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";
import { useNavTimingStage } from "@/utils/navTiming";

export default function AppearancePage() {
  useNavTimingStage("settings-appearance", "page", "content", true);
  useNavTimingStage("settings-appearance", "page", "full", true);
  return (
    <SettingsScrollPage>
      <AppearanceSettings />
    </SettingsScrollPage>
  );
}
