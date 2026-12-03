import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { ListGroup } from "@/components/list/ListGroup";
import { ListItem } from "@/components/list/ListItem";
import { CustomHeadersSettings } from "@/components/settings/CustomHeadersSettings";
import { LocalNetworkSettings } from "@/components/settings/LocalNetworkSettings";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";
import { useDismissKeyboardOnLeave } from "@/hooks/useDismissKeyboardOnLeave";
import { apiAtom } from "@/providers/JellyfinProvider";
import { storage } from "@/utils/mmkv";

export default function NetworkSettingsPage() {
  useDismissKeyboardOnLeave();
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);

  const remoteUrl = storage.getString("serverUrl");

  return (
    <SettingsScrollPage>
      <ListGroup title={t("home.settings.network.current_server")}>
        <ListItem
          title={t("home.settings.network.remote_url")}
          subtitle={remoteUrl ?? t("home.settings.network.not_configured")}
          icon='globe-outline'
        />
        <ListItem
          title={t("home.settings.network.active_url")}
          subtitle={api?.basePath ?? t("home.settings.network.not_connected")}
          icon='link-outline'
        />
      </ListGroup>

      <LocalNetworkSettings />

      <CustomHeadersSettings />
    </SettingsScrollPage>
  );
}
