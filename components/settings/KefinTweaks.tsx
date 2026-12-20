import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import {
  pluginSettingsAtom,
  useSetting,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

export const KefinTweaksSettings = () => {
  const isEnabled = useSetting("useKefinTweaks") ?? false;
  const updateSettings = useUpdateSettings();
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const { t } = useTranslation();

  const locked = pluginSettings?.useKefinTweaks?.locked === true;

  return (
    <ListGroup title={t("home.settings.plugins.kefinTweaks.watchlist_title")}>
      <ListItem
        title={t("home.settings.plugins.kefinTweaks.watchlist_enabler")}
        disabledByAdmin={locked}
      >
        <SettingSwitch
          value={isEnabled}
          disabled={locked}
          onValueChange={(value) => updateSettings({ useKefinTweaks: value })}
        />
      </ListItem>
    </ListGroup>
  );
};
