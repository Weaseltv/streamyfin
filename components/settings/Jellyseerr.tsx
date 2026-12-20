import { useMutation } from "@tanstack/react-query";
import { useAtom, useAtomValue } from "jotai";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { toast } from "sonner-native";
import { NeonBoard } from "@/constants/Colors";
import { glow } from "@/constants/neon";
import { useIntegrationHeaders } from "@/hooks/useIntegrationHeaders";
import { JellyseerrApi, useJellyseerr } from "@/hooks/useJellyseerr";
import { userAtom } from "@/providers/JellyfinProvider";
import { requestAccessAtom } from "@/utils/atoms/requestStatus";
import {
  pluginSettingsAtom,
  useSetting,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import {
  currentViewer,
  passwordSignIn,
} from "@/utils/requestStatus/native/signIn";
import { jellyseerrProbe } from "@/utils/serverUrl/probes/jellyseerr";
import { resolveServerUrl } from "@/utils/serverUrl/resolve";
import { ServerUrlField } from "../common/ServerUrlField";
import { Text } from "../common/Text";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";
import { CustomHeaderSelector } from "./CustomHeaderSelector";
import { PluginField, PluginTextInput } from "./PluginSettings";
import {
  SettingsCard,
  SettingsDangerButton,
  SettingsDivider,
  SettingsPrimaryButton,
  SettingsSectionLabel,
} from "./SettingsLook";

export const JellyseerrSettings = () => {
  const { jellyseerrUser, setJellyseerrUser, clearAllJellyseerData } =
    useJellyseerr();

  const { t } = useTranslation();

  const [user] = useAtom(userAtom);
  const savedJellyseerrServerUrl = useSetting("jellyseerrServerUrl");
  const updateSettings = useUpdateSettings();
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  // Phones: no request sign-in for a kid profile or before this session's
  // policy is confirmed (plan 5.3 rule 8). Always true on the TV builds.
  const requestAccess = useAtomValue(requestAccessAtom);
  // Only the server URL is admin-lockable — the password stays editable so
  // the user can still sign in to the admin-pinned Jellyseerr server.
  const urlLocked = pluginSettings?.jellyseerrServerUrl?.locked === true;

  const [jellyseerrPassword, setJellyseerrPassword] = useState<
    string | undefined
  >(undefined);

  const [jellyseerrServerUrl, setjellyseerrServerUrl] = useState<string>(
    savedJellyseerrServerUrl ?? "",
  );
  const [resolvedUrl, setResolvedUrl] = useState<string | undefined>(
    savedJellyseerrServerUrl ?? undefined,
  );

  const { headers: customHeaders, resolveOptions } =
    useIntegrationHeaders("jellyseerr");

  const loginToJellyseerrMutation = useMutation({
    mutationFn: async () => {
      if (!user?.Name)
        throw new Error("Missing required information for login");
      if (!requestAccess) throw new Error("Requests are not available");

      // When the URL is admin-pinned, target that server directly. Otherwise
      // trust resolvedUrl only while it matches the field (the field adopts
      // the canonical URL after a successful resolve); any other input is
      // resolved fresh here, so tapping Login right after editing can never
      // silently target the previous server.
      let finalUrl = "";
      if (urlLocked) {
        finalUrl = savedJellyseerrServerUrl ?? "";
      } else if (resolvedUrl && resolvedUrl === jellyseerrServerUrl) {
        finalUrl = resolvedUrl;
      } else if (jellyseerrServerUrl) {
        const resolved = await resolveServerUrl(
          jellyseerrServerUrl,
          jellyseerrProbe,
          { headers: customHeaders },
        );
        if (!resolved.ok) throw new Error("Invalid server url");
        finalUrl = resolved.url;
      }
      if (!finalUrl) throw new Error("Missing server url");

      if (!Platform.isTV) {
        // Phones (plan 5.3 rule 1): through the one sign-in queue; saved only
        // if still current and the same person is signed in. The server URL
        // is saved first, so no session pairs the new user with the old URL.
        const result = await passwordSignIn({
          url: finalUrl,
          username: user.Name,
          password: jellyseerrPassword || "",
          viewer: currentViewer(),
          headers: customHeaders,
          testFirst: true,
          beforeSave: () => updateSettings({ jellyseerrServerUrl: finalUrl }),
        });
        if (result.kind !== "signed_in") throw new Error("Invalid server url");
        return { user: result.user, url: finalUrl };
      }

      const jellyseerrTempApi = new JellyseerrApi(finalUrl, customHeaders);
      const testResult = await jellyseerrTempApi.test();
      if (!testResult.isValid) throw new Error("Invalid server url");
      const loggedInUser = await jellyseerrTempApi.login(
        user.Name,
        jellyseerrPassword || "",
      );
      return { user: loggedInUser, url: finalUrl };
    },
    onSuccess: ({ user: loggedInUser, url }) => {
      setJellyseerrUser(loggedInUser);
      setResolvedUrl(url);
      updateSettings({ jellyseerrServerUrl: url });
    },
    onError: () => {
      toast.error(t("jellyseerr.failed_to_login"));
    },
    onSettled: () => {
      setJellyseerrPassword(undefined);
    },
  });

  const clearData = () => {
    clearAllJellyseerData().finally(() => {
      setJellyseerrUser(undefined);
      setJellyseerrPassword(undefined);
      setjellyseerrServerUrl("");
      setResolvedUrl(undefined);
    });
  };

  const unlimited = t("home.settings.plugins.jellyseerr.unlimited");

  if (jellyseerrUser)
    return (
      <>
        <SettingsSectionLabel
          title={t("home.settings.plugins.jellyseerr.status_title")}
        />
        <SettingsCard style={{ paddingHorizontal: 18, paddingVertical: 18 }}>
          <StatusPill label={t("home.settings.plugins.status_connected")} />
          {savedJellyseerrServerUrl ? (
            <>
              <Text variant='meta' muted style={{ marginTop: 16 }}>
                {t("home.settings.plugins.jellyseerr.server")}
              </Text>
              <Text variant='settingsLabel' style={{ marginTop: 2 }}>
                {savedJellyseerrServerUrl}
              </Text>
            </>
          ) : null}
        </SettingsCard>

        <ListGroup title={t("home.settings.plugins.jellyseerr.requests_title")}>
          <ListItem
            title={t("home.settings.plugins.jellyseerr.total_media_requests")}
            value={jellyseerrUser?.requestCount?.toString()}
          />
          <ListItem
            title={t("home.settings.plugins.jellyseerr.movie_quota_limit")}
            value={jellyseerrUser?.movieQuotaLimit?.toString() ?? unlimited}
          />
          <ListItem
            title={t("home.settings.plugins.jellyseerr.movie_quota_days")}
            value={jellyseerrUser?.movieQuotaDays?.toString() ?? unlimited}
          />
          <ListItem
            title={t("home.settings.plugins.jellyseerr.tv_quota_limit")}
            value={jellyseerrUser?.tvQuotaLimit?.toString() ?? unlimited}
          />
          <ListItem
            title={t("home.settings.plugins.jellyseerr.tv_quota_days")}
            value={jellyseerrUser?.tvQuotaDays?.toString() ?? unlimited}
          />
        </ListGroup>

        <View style={{ paddingTop: 32 }}>
          <SettingsDangerButton
            label={t(
              "home.settings.plugins.jellyseerr.reset_jellyseerr_config_button",
            )}
            onPress={clearData}
          />
        </View>
      </>
    );

  return (
    <>
      <SettingsSectionLabel
        title={t("home.settings.plugins.jellyseerr.server_title")}
      />
      <SettingsCard>
        <PluginField
          label={t("home.settings.plugins.jellyseerr.server_url")}
          locked={urlLocked}
        >
          <Text variant='meta' muted>
            {t("home.settings.plugins.jellyseerr.server_url_hint")}
          </Text>
          <ServerUrlField
            value={
              urlLocked ? (savedJellyseerrServerUrl ?? "") : jellyseerrServerUrl
            }
            onChangeText={(url) => {
              setjellyseerrServerUrl(url);
              // Editing invalidates the previous resolution.
              setResolvedUrl(undefined);
            }}
            onResolved={(url) => setResolvedUrl(url)}
            placeholder={t(
              "home.settings.plugins.jellyseerr.server_url_placeholder",
            )}
            editable={!urlLocked && !loginToJellyseerrMutation.isPending}
            probe={jellyseerrProbe}
            resolveOptions={resolveOptions}
          />
        </PluginField>
      </SettingsCard>

      <CustomHeaderSelector
        integrationKey='jellyseerr'
        title={t("custom_headers.title")}
        description={t("custom_headers.integration_description")}
      />

      <SettingsSectionLabel
        title={t("home.settings.plugins.jellyseerr.sign_in_title")}
      />
      <SettingsCard>
        <PluginField label={t("home.settings.plugins.jellyseerr.password")}>
          <PluginTextInput
            autoFocus={true}
            focusable={true}
            placeholder={t(
              "home.settings.plugins.jellyseerr.password_placeholder",
              { username: user?.Name },
            )}
            value={jellyseerrPassword}
            keyboardType='default'
            secureTextEntry={true}
            returnKeyType='done'
            autoCapitalize='none'
            textContentType='password'
            clearButtonMode='while-editing'
            onChangeText={setJellyseerrPassword}
            editable={!loginToJellyseerrMutation.isPending}
          />
        </PluginField>
        <SettingsDivider />
        <View style={{ padding: 14 }}>
          <SettingsPrimaryButton
            icon='log-in-outline'
            label={t("home.settings.plugins.jellyseerr.login_button")}
            chevron={false}
            loading={loginToJellyseerrMutation.isPending}
            onPress={() => loginToJellyseerrMutation.mutate()}
          />
        </View>
      </SettingsCard>
    </>
  );
};

/** "CONNECTED": the small yellow status pill of the WeaselTV Settings. */
const StatusPill: React.FC<{ label: string }> = ({ label }) => (
  <View
    style={[
      {
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        minHeight: 32,
        paddingHorizontal: 14,
        borderRadius: 16,
        backgroundColor: NeonBoard.settings,
      },
      glow(NeonBoard.settings, 14, 0.45),
    ]}
  >
    <View
      style={{
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: NeonBoard.onAccent,
      }}
    />
    <Text variant='settingsHeading' accent={NeonBoard.onAccent}>
      {label}
    </Text>
  </View>
);
