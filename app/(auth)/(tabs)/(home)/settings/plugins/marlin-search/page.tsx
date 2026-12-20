import { useAtomValue } from "jotai";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking } from "react-native";
import { toast } from "sonner-native";
import { ServerUrlStatusText } from "@/components/common/ServerUrlStatusText";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { Text } from "@/components/common/Text";
import { ListGroup } from "@/components/list/ListGroup";
import { ListItem } from "@/components/list/ListItem";
import { CustomHeaderSelector } from "@/components/settings/CustomHeaderSelector";
import {
  PluginField,
  PluginHeaderSaveButton,
  PluginTextInput,
} from "@/components/settings/PluginSettings";
import {
  SettingsCard,
  SettingsNote,
  SettingsScrollPage,
  SettingsSectionLabel,
} from "@/components/settings/SettingsLook";
import { NeonBoard } from "@/constants/Colors";
import { useDismissKeyboardOnLeave } from "@/hooks/useDismissKeyboardOnLeave";
import { useIntegrationHeaders } from "@/hooks/useIntegrationHeaders";
import { useNetworkAwareQueryClient } from "@/hooks/useNetworkAwareQueryClient";
import { useServerUrlResolver } from "@/hooks/useServerUrlResolver";
import {
  pluginSettingsAtom,
  useSetting,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { useStackHeaderRight } from "@/utils/customHeaderSlot";
import { reachabilityProbe } from "@/utils/serverUrl/probes/reachability";

export default function MarlinSearchPage() {
  useDismissKeyboardOnLeave();
  const { t } = useTranslation();
  const marlinServerUrl = useSetting("marlinServerUrl");
  const searchEngine = useSetting("searchEngine");
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const updateSettings = useUpdateSettings();
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const queryClient = useNetworkAwareQueryClient();

  const [value, setValue] = useState<string>(marlinServerUrl || "");
  const valueRef = useRef(value);
  valueRef.current = value;
  const { resolveOptions } = useIntegrationHeaders("marlin");
  const urlResolver = useServerUrlResolver(reachabilityProbe, resolveOptions);

  const searchEngineLocked = pluginSettings?.searchEngine?.locked === true;
  const marlinUrlLocked = pluginSettings?.marlinServerUrl?.locked === true;
  // Effective (user/admin merged) URL, same source the search screen uses —
  // the raw plugin value misses a user-configured Streamystats.
  const hasStreamystats = !!streamyStatsServerUrl;

  const onSave = async (val: string) => {
    // Persist the canonical resolved URL when the server answers; keep the
    // raw input as fallback so the URL can be saved while the host is down.
    const raw = val.trim();
    let toPersist = !raw.endsWith("/") ? raw : raw.slice(0, -1);
    if (raw) {
      const result = await urlResolver.resolve(raw);
      if (result.ok) {
        toPersist = result.url;
        setValue(result.url);
      }
    }
    updateSettings({ marlinServerUrl: toPersist });
    toast.success(t("home.settings.plugins.marlin_search.toasts.saved"));
  };
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const handleOpenLink = () => {
    Linking.openURL("https://github.com/fredrikburmester/marlin-search");
  };

  // Drawn at the right of the Settings heading's back link via customHeaderSlot
  // with refs so typing never triggers navigation.setOptions or SettingsHeading re-renders.
  useStackHeaderRight(
    marlinUrlLocked
      ? undefined
      : () => (
          <PluginHeaderSaveButton
            label={t("home.settings.plugins.marlin_search.save_button")}
            onPress={() => void onSaveRef.current(valueRef.current)}
          />
        ),
    [marlinUrlLocked, t],
    { customHeader: true },
  );

  return (
    <SettingsScrollPage>
      <ListGroup title={t("home.settings.plugins.marlin_search.search_title")}>
        {/* disabledByAdmin renders the "Disabled by admin" notice as the row's
            subtitle (same pattern as the Streamystats settings) — no clipping. */}
        <ListItem
          title={t("home.settings.plugins.marlin_search.enable_marlin_search")}
          disabledByAdmin={searchEngineLocked}
          // Streamystats owns the search engine while configured — block the
          // row tap too, not just the Switch, so it can't force "Jellyfin".
          disabled={hasStreamystats}
          onPress={() => {
            updateSettings({ searchEngine: "Jellyfin" });
            queryClient.invalidateQueries({ queryKey: ["search"] });
          }}
        >
          <SettingSwitch
            value={searchEngine === "Marlin"}
            disabled={searchEngineLocked || hasStreamystats}
            onValueChange={(val) => {
              updateSettings({ searchEngine: val ? "Marlin" : "Jellyfin" });
              queryClient.invalidateQueries({ queryKey: ["search"] });
            }}
          />
        </ListItem>
      </ListGroup>

      <SettingsSectionLabel
        title={t("home.settings.plugins.marlin_search.server_title")}
      />
      <SettingsCard>
        <PluginField
          label={t("home.settings.plugins.marlin_search.url")}
          locked={marlinUrlLocked}
        >
          <PluginTextInput
            editable={!marlinUrlLocked && searchEngine === "Marlin"}
            placeholder={t(
              "home.settings.plugins.marlin_search.server_url_placeholder",
            )}
            value={value}
            keyboardType='url'
            returnKeyType='done'
            autoCapitalize='none'
            textContentType='URL'
            onChangeText={(text) => {
              setValue(text);
              // Editing invalidates the previous resolution status.
              urlResolver.reset();
            }}
            onBlur={() => {
              const candidate = value.trim();
              if (candidate) {
                urlResolver.resolve(candidate).then((r) => {
                  if (r.ok) setValue(r.url);
                });
              }
            }}
          />
          <ServerUrlStatusText state={urlResolver} />
        </PluginField>
      </SettingsCard>
      <SettingsNote>
        {t("home.settings.plugins.marlin_search.marlin_search_hint")}{" "}
        <Text
          variant='meta'
          accent={NeonBoard.settings}
          onPress={handleOpenLink}
        >
          {t("home.settings.plugins.marlin_search.read_more_about_marlin")}
        </Text>
      </SettingsNote>

      <CustomHeaderSelector
        integrationKey='marlin'
        title={t("custom_headers.title")}
        description={t("custom_headers.integration_description")}
      />
    </SettingsScrollPage>
  );
}
