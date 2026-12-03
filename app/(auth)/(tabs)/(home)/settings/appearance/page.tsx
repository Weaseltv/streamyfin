import { AppearanceSettings } from "@/components/settings/AppearanceSettings";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";

export default function AppearancePage() {
  return (
    <SettingsScrollPage>
      <AppearanceSettings />
    </SettingsScrollPage>
  );
}
