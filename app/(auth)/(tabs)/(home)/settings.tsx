import type { PublicSystemInfo } from "@jellyfin/sdk/lib/generated-client/models";
import { getLocalizationApi, getSystemApi } from "@jellyfin/sdk/lib/utils/api";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { t } from "i18next";
import { useAtomValue } from "jotai";
import { useEffect } from "react";
import { InteractionManager, Platform } from "react-native";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { ListGroup } from "@/components/list/ListGroup";
import { ListItem } from "@/components/list/ListItem";
import { AppLanguageSelector } from "@/components/settings/AppLanguageSelector";
import { QuickConnect } from "@/components/settings/QuickConnect";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";
import { SettingsStatusCard } from "@/components/settings/SettingsStatusCard";
import { StorageSettings } from "@/components/settings/StorageSettings";
import { UserGuideSection } from "@/components/settings/UserGuideSection";
import { UserInfo } from "@/components/settings/UserInfo";
import { sectionAccent } from "@/constants/Colors";
import useRouter from "@/hooks/useAppRouter";
import { useRequestUpdatesSetting } from "@/hooks/useRequestStatus";
import { apiAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { notificationPermissionAtom } from "@/utils/atoms/requestPush";
import { requestsTabVisibleAtom } from "@/utils/atoms/requestStatus";
import { markNavStart, useNavTimingStage } from "@/utils/navTiming";

// TV-specific settings component
const SettingsTV = Platform.isTV ? require("./settings.tv").default : null;

const ACCENT = sectionAccent("settings");
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

// Mobile settings component
function SettingsMobile() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const api = useAtomValue(apiAtom);
  const isOffline = useOfflineMode();
  const requestsVisible = useAtomValue(requestsTabVisibleAtom);
  const permission = useAtomValue(notificationPermissionAtom);
  const [updatesEnabled, setUpdatesEnabled] = useRequestUpdatesSetting();

  useSetPageAccent(ACCENT);
  useNavTimingStage("settings", "hub", "content", true);
  useNavTimingStage("settings", "hub", "full", true);

  // Idle-prefetch cultures and serverInfo while the member is on the Settings
  // hub so Audio & Subtitles opens with `isReady === true` at 0ms.
  useEffect(() => {
    if (!api || isOffline || !onlineManager.isOnline()) return;
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      if (cancelled) return;
      void queryClient.prefetchQuery({
        queryKey: ["cultures"],
        queryFn: async ({ signal }) => {
          const res = await getLocalizationApi(api).getCultures({ signal });
          return res.data;
        },
        staleTime: TWELVE_HOURS_MS,
      });
      void queryClient.prefetchQuery({
        queryKey: ["jellyfin", "serverInfo"],
        queryFn: async ({ signal }): Promise<PublicSystemInfo | null> => {
          return (await getSystemApi(api).getPublicSystemInfo({ signal })).data;
        },
        staleTime: TWELVE_HOURS_MS,
      });
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [api, isOffline, queryClient]);

  // The WeaselTV app's Settings (owner mockup, 2026-12-03): Help, Quick
  // Connect, the Status card, then the settings, Storage, About and Log out.
  // The title is the stack header (`settingsScreenOptions`).
  return (
    <SettingsScrollPage>
      <UserGuideSection />

      <QuickConnect accent={ACCENT} />

      <SettingsStatusCard />

      <AppLanguageSelector />

      <ListGroup title={t("home.settings.categories.title")} accent={ACCENT}>
        <ListItem
          onPress={() => {
            markNavStart("settings-playback", "page");
            router.push("/settings/playback-controls/page");
          }}
          icon='play-circle-outline'
          showArrow
          title={t("home.settings.playback_controls.title")}
        />
        <ListItem
          onPress={() => {
            markNavStart("settings-audio", "page");
            router.push("/settings/audio-subtitles/page");
          }}
          icon='chatbox-ellipses-outline'
          showArrow
          title={t("home.settings.audio_subtitles.title")}
        />
        <ListItem
          onPress={() => {
            markNavStart("settings-appearance", "page");
            router.push("/settings/appearance/page");
          }}
          icon='text-outline'
          showArrow
          title={t("home.settings.appearance.title")}
        />
        {/* Plugins, Intro and Network are hidden from the hub on
            purpose. Their routes stay registered in _layout.tsx: Watchlists
            deep-links straight to the Streamystats plugin page, and the
            first-launch intro still shows itself via hasShownIntro. */}
        <ListItem
          onPress={() => {
            markNavStart("settings-logs", "page");
            router.push("/settings/logs/page");
          }}
          icon='list-outline'
          showArrow
          title={t("home.settings.logs.logs_title")}
        />
      </ListGroup>

      {requestsVisible && (
        // Phones only (never a kid profile): the request update card and, from pull request 7,
        // phone notifications (plan 5.9). Stored per account; off acknowledges pending updates.
        <ListGroup title={t("request_status.settings.group")} accent={ACCENT}>
          <ListItem
            title={t("request_status.settings.notifications")}
            subtitle={t("request_status.settings.notifications_subtitle")}
          >
            <SettingSwitch
              value={updatesEnabled}
              onValueChange={setUpdatesEnabled}
            />
          </ListItem>
          {updatesEnabled && permission === false ? (
            <ListItem
              title={t("request_status.settings.permission_off")}
              subtitleColor='red'
            />
          ) : null}
        </ListGroup>
      )}

      <StorageSettings />

      <UserInfo accent={ACCENT} />
    </SettingsScrollPage>
  );
}

export default function settings() {
  // Use TV settings component on TV platforms
  if (Platform.isTV && SettingsTV) {
    return <SettingsTV />;
  }

  return <SettingsMobile />;
}
