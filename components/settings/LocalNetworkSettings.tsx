import { Ionicons } from "@expo/vector-icons";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TouchableOpacity, View } from "react-native";
import { toast } from "sonner-native";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import {
  SettingsCard,
  SettingsNote,
  SettingsSectionLabel,
} from "@/components/settings/SettingsLook";
import { NeonBoard } from "@/constants/Colors";
import { useWifiSSID } from "@/hooks/useWifiSSID";
import { openLocationSettings } from "@/modules/wifi-ssid";
import { useServerUrl } from "@/providers/ServerUrlProvider";
import { storage } from "@/utils/mmkv";
import {
  getServerLocalConfig,
  type LocalNetworkConfig,
  updateServerLocalConfig,
} from "@/utils/secureCredentials";
import { jellyfinProbe } from "@/utils/serverUrl/probes/jellyfin";
import { ServerUrlField } from "../common/ServerUrlField";
import { Text } from "../common/Text";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

const DEFAULT_CONFIG: LocalNetworkConfig = {
  localUrl: "",
  homeWifiSSIDs: [],
  enabled: false,
};

interface StatusDisplayProps {
  currentSSID: string | null;
  connectedToWifi: boolean;
  isUsingLocalUrl: boolean;
  locationBlocked: boolean;
  onOpenLocationSettings: () => void;
  t: (key: string) => string;
}

/**
 * The Status section: the Wi-Fi the phone is on and which address is in use,
 * with a way into the Location settings when the network name is hidden.
 */
function StatusDisplay({
  currentSSID,
  connectedToWifi,
  isUsingLocalUrl,
  locationBlocked,
  onOpenLocationSettings,
  t,
}: StatusDisplayProps): React.ReactElement {
  const wifiStatus = currentSSID
    ? currentSSID
    : connectedToWifi
      ? t("home.settings.network.ssid_hidden")
      : t("home.settings.network.not_connected");
  const urlType = isUsingLocalUrl
    ? t("home.settings.network.local")
    : t("home.settings.network.remote");
  const urlTypeColor = isUsingLocalUrl ? NeonBoard.green : NeonBoard.volt;

  return (
    <View>
      <ListGroup title={t("jellyseerr.status")}>
        <ListItem
          title={t("home.settings.network.current_wifi")}
          value={wifiStatus}
        />
        <ListItem title={t("home.settings.network.using_url")}>
          <Text variant='settingsValue' style={{ color: urlTypeColor }}>
            {urlType}
          </Text>
        </ListItem>
        {locationBlocked ? (
          <ListItem
            title={t("home.settings.network.open_location_settings")}
            icon='location-outline'
            onPress={onOpenLocationSettings}
            showArrow
          />
        ) : null}
      </ListGroup>
      {locationBlocked ? (
        <Text
          variant='meta'
          style={{
            color: NeonBoard.warn,
            paddingHorizontal: 5,
            paddingTop: 12,
          }}
        >
          {t("home.settings.network.location_off_description")}
        </Text>
      ) : null}
    </View>
  );
}

export function LocalNetworkSettings(): React.ReactElement | null {
  const { t } = useTranslation();
  const { permissionStatus, requestPermission } = useWifiSSID();
  const { isUsingLocalUrl, currentSSID, connectedToWifi, refreshUrlState } =
    useServerUrl();

  // Connected to Wi-Fi and have permission, but the OS won't reveal the SSID —
  // on Android this means device Location services are off.
  const locationBlocked =
    permissionStatus === "granted" && connectedToWifi && !currentSSID;

  const handleOpenLocationSettings = useCallback(() => {
    openLocationSettings();
  }, []);

  const remoteUrl = storage.getString("serverUrl");
  const [config, setConfig] = useState<LocalNetworkConfig>(DEFAULT_CONFIG);
  // Draft of the URL being typed: persisting every keystroke would run
  // refreshUrlState on half-typed values; the field commits on blur instead.
  const [localUrlDraft, setLocalUrlDraft] = useState<string>(
    DEFAULT_CONFIG.localUrl,
  );

  useEffect(() => {
    if (remoteUrl) {
      const existingConfig = getServerLocalConfig(remoteUrl);
      if (existingConfig) {
        setConfig(existingConfig);
        setLocalUrlDraft(existingConfig.localUrl);
      } else {
        // Server without a saved LAN config: reset instead of leaking the
        // previously selected server's values into it.
        setConfig(DEFAULT_CONFIG);
        setLocalUrlDraft(DEFAULT_CONFIG.localUrl);
      }
    }
  }, [remoteUrl]);

  const saveConfig = useCallback(
    (newConfig: LocalNetworkConfig) => {
      if (!remoteUrl) return;
      setConfig(newConfig);
      updateServerLocalConfig(remoteUrl, newConfig);
      // Trigger URL re-evaluation after config change
      refreshUrlState();
    },
    [remoteUrl, refreshUrlState],
  );

  const handleToggleEnabled = useCallback(
    async (enabled: boolean) => {
      if (enabled && permissionStatus !== "granted") {
        const granted = await requestPermission();
        if (!granted) {
          toast.error(t("home.settings.network.permission_denied"));
          return;
        }
      }
      saveConfig({ ...config, enabled });
    },
    [config, permissionStatus, requestPermission, saveConfig, t],
  );

  const handleLocalUrlCommit = useCallback(
    (localUrl: string) => {
      saveConfig({ ...config, localUrl });
    },
    [config, saveConfig],
  );

  const handleAddCurrentNetwork = useCallback(() => {
    if (!currentSSID) {
      toast.error(t("home.settings.network.no_wifi_connected"));
      return;
    }
    if (config.homeWifiSSIDs.includes(currentSSID)) {
      toast.info(t("home.settings.network.network_already_added"));
      return;
    }
    saveConfig({
      ...config,
      homeWifiSSIDs: [...config.homeWifiSSIDs, currentSSID],
    });
    toast.success(t("home.settings.network.network_added"));
  }, [config, currentSSID, saveConfig, t]);

  const handleRemoveNetwork = useCallback(
    (ssidToRemove: string) => {
      saveConfig({
        ...config,
        homeWifiSSIDs: config.homeWifiSSIDs.filter((s) => s !== ssidToRemove),
      });
    },
    [config, saveConfig],
  );

  if (!remoteUrl) return null;

  const addNetworkButtonText = currentSSID
    ? t("home.settings.network.add_current_network", { ssid: currentSSID })
    : t("home.settings.network.not_connected_to_wifi");

  return (
    <View>
      <ListGroup title={t("home.settings.network.local_network")}>
        <ListItem
          title={t("home.settings.network.auto_switch_enabled")}
          subtitle={t("home.settings.network.auto_switch_description")}
        >
          <SettingSwitch
            value={config.enabled}
            onValueChange={handleToggleEnabled}
          />
        </ListItem>
      </ListGroup>

      {config.enabled && (
        <View>
          <SettingsSectionLabel title={t("home.settings.network.local_url")} />
          <SettingsCard style={{ padding: 16 }}>
            <ServerUrlField
              value={localUrlDraft}
              onChangeText={setLocalUrlDraft}
              onCommit={handleLocalUrlCommit}
              probe={jellyfinProbe}
              placeholder={t("home.settings.network.local_url_placeholder")}
            />
          </SettingsCard>
          <SettingsNote>
            {t("home.settings.network.local_url_hint")}
          </SettingsNote>

          <ListGroup title={t("home.settings.network.home_wifi_networks")}>
            {config.homeWifiSSIDs.map((wifiSSID) => (
              <ListItem key={wifiSSID} title={wifiSSID} icon='wifi-outline'>
                <TouchableOpacity
                  onPress={() => handleRemoveNetwork(wifiSSID)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityRole='button'
                  accessibilityLabel={t(
                    "home.settings.network.remove_network",
                    {
                      ssid: wifiSSID,
                    },
                  )}
                >
                  <Ionicons
                    name='trash-outline'
                    size={22}
                    color={NeonBoard.red}
                  />
                </TouchableOpacity>
              </ListItem>
            ))}
            {config.homeWifiSSIDs.length === 0 && (
              <ListItem
                title={t("home.settings.network.no_networks_configured")}
                subtitle={t("home.settings.network.add_network_hint")}
              />
            )}
            {!locationBlocked && (
              <ListItem
                title={addNetworkButtonText}
                icon='add-circle-outline'
                textColor='blue'
                onPress={handleAddCurrentNetwork}
                disabled={!currentSSID || permissionStatus !== "granted"}
              />
            )}
          </ListGroup>

          <StatusDisplay
            currentSSID={currentSSID}
            connectedToWifi={connectedToWifi}
            isUsingLocalUrl={isUsingLocalUrl}
            locationBlocked={locationBlocked}
            onOpenLocationSettings={handleOpenLocationSettings}
            t={t}
          />
        </View>
      )}

      {permissionStatus === "denied" && (
        <Text
          variant='meta'
          style={{ color: NeonBoard.red, paddingHorizontal: 5, paddingTop: 12 }}
        >
          {t("home.settings.network.permission_denied_explanation")}
        </Text>
      )}
    </View>
  );
}
