import { getUserViewsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { LoadingLine } from "@/components/common/LoadingLine";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { ListGroup } from "@/components/list/ListGroup";
import { ListItem } from "@/components/list/ListItem";
import DisabledSetting from "@/components/settings/DisabledSetting";
import {
  SettingsNote,
  SettingsScrollPage,
} from "@/components/settings/SettingsLook";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useSettings } from "@/utils/atoms/settings";
import { sortWeaselLibraries } from "@/utils/weaselLibraryOrder";

/**
 * Settings → Appearance → Hide libraries (also served at the older
 * Settings → Hide libraries route): one panel with a switch row per library
 * and the explanation in grey under it.
 */
export default function AppearanceHideLibrariesPage() {
  const { settings, updateSettings, pluginSettings } = useSettings();
  const user = useAtomValue(userAtom);
  const api = useAtomValue(apiAtom);

  const { t } = useTranslation();

  const { data, isLoading } = useQuery({
    queryKey: ["user-views", user?.Id],
    queryFn: async () => {
      const response = await getUserViewsApi(api!).getUserViews({
        userId: user?.Id,
      });

      return sortWeaselLibraries(response.data.Items) || null;
    },
  });

  if (!settings) return null;

  if (isLoading) return <LoadingLine />;

  return (
    <SettingsScrollPage>
      <DisabledSetting
        disabled={pluginSettings?.hiddenLibraries?.locked === true}
      >
        <ListGroup title={t("home.settings.appearance.libraries_section")}>
          {data?.map((view) => (
            <ListItem key={view.Id} title={view.Name}>
              <SettingSwitch
                value={settings.hiddenLibraries?.includes(view.Id!) || false}
                onValueChange={(value) => {
                  updateSettings({
                    hiddenLibraries: value
                      ? [...(settings.hiddenLibraries || []), view.Id!]
                      : settings.hiddenLibraries?.filter(
                          (id) => id !== view.Id,
                        ),
                  });
                }}
              />
            </ListItem>
          ))}
        </ListGroup>
        <SettingsNote>
          {t("home.settings.other.select_libraries_you_want_to_hide")}
        </SettingsNote>
      </DisabledSetting>
    </SettingsScrollPage>
  );
}
