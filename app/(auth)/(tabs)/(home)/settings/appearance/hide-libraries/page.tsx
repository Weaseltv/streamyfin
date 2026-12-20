import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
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
import {
  pluginSettingsAtom,
  useSetting,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { useNavTimingStage } from "@/utils/navTiming";
import { userViewsQuery } from "@/utils/query/userViews";
import { sortWeaselLibraries } from "@/utils/weaselLibraryOrder";

const selectSortedLibraries = (items: BaseItemDto[] | null) =>
  sortWeaselLibraries(items) || null;

/**
 * Settings → Appearance → Hide libraries (also served at the older
 * Settings → Hide libraries route): one panel with a switch row per library
 * and the explanation in grey under it.
 */
export default function AppearanceHideLibrariesPage() {
  const hiddenLibraries = useSetting("hiddenLibraries");
  const updateSettings = useUpdateSettings();
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const user = useAtomValue(userAtom);
  const api = useAtomValue(apiAtom);

  const { t } = useTranslation();

  const { data, isLoading } = useQuery({
    ...userViewsQuery(api, user?.Id),
    select: selectSortedLibraries,
  });

  useNavTimingStage("settings-hide-libraries", "page", "content", true);
  useNavTimingStage(
    "settings-hide-libraries",
    "page",
    "full",
    data !== undefined && !isLoading,
  );

  if (!data && isLoading) return <LoadingLine active />;

  return (
    <SettingsScrollPage>
      <DisabledSetting
        disabled={pluginSettings?.hiddenLibraries?.locked === true}
      >
        <ListGroup title={t("home.settings.appearance.libraries_section")}>
          {data?.map((view) => (
            <ListItem key={view.Id} title={view.Name}>
              <SettingSwitch
                value={hiddenLibraries?.includes(view.Id!) || false}
                onValueChange={(value) => {
                  updateSettings({
                    hiddenLibraries: value
                      ? [...(hiddenLibraries || []), view.Id!]
                      : hiddenLibraries?.filter((id) => id !== view.Id),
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
