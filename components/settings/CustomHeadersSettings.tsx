import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import {
  SettingsCard,
  SettingsNote,
  SettingsSectionLabel,
} from "@/components/settings/SettingsLook";
import type { CustomHeader } from "@/utils/customHeaders";
import { storage } from "@/utils/mmkv";
import {
  getServerCustomHeaders,
  updateServerCustomHeaders,
} from "@/utils/secureCredentials";
import { CustomHeaderList } from "./CustomHeaderList";

/**
 * Custom proxy auth headers for the connected Jellyfin server — for servers
 * behind Cloudflare Zero Trust, Pangolin and similar gateways.
 */
export function CustomHeadersSettings(): React.ReactElement | null {
  const { t } = useTranslation();
  // The remote address is the one headers are keyed on: a local-network URL
  // reaches the server directly and never goes through the gateway.
  const remoteUrl = storage.getString("serverUrl");
  const [headers, setHeaders] = useState<CustomHeader[]>([]);

  useEffect(() => {
    setHeaders(remoteUrl ? getServerCustomHeaders(remoteUrl) : []);
  }, [remoteUrl]);

  const persist = useCallback(
    (next: CustomHeader[]) => {
      if (!remoteUrl) return;
      updateServerCustomHeaders(remoteUrl, next);
    },
    [remoteUrl],
  );

  if (!remoteUrl) return null;

  // The panel holds the header blocks and the add rows; the explanation and
  // the keychain note sit under it in grey.
  return (
    <View>
      <SettingsSectionLabel title={t("custom_headers.title")} />
      <SettingsCard>
        <CustomHeaderList
          headers={headers}
          onChange={setHeaders}
          onCommit={persist}
          settingsPanel
        />
      </SettingsCard>
      <SettingsNote>{t("custom_headers.description")}</SettingsNote>
      <SettingsNote>{t("custom_headers.security_note")}</SettingsNote>
    </View>
  );
}
