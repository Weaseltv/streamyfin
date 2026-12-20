import * as Application from "expo-application";
import { useKeepAwake } from "expo-keep-awake";
import { useAtom, useAtomValue } from "jotai";
import type React from "react";
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  AppState,
  InteractionManager,
  Platform,
  ScrollView,
  View,
} from "react-native";
import { toast } from "sonner-native";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Text } from "@/components/common/Text";
import { useAppUpdate } from "@/hooks/useAppUpdate";
import AppUpdater, { errorCode } from "@/modules/app-updater";
import {
  apiAtom,
  pendingAccountSaveAtom,
  userAtom,
} from "@/providers/JellyfinProvider";
import {
  downloadPercent,
  splitReleaseNotes,
  UPDATE_PROMPT_SHOWN_AT_KEY,
} from "@/utils/appUpdate";
import { appUpdatePromptAtom, playerOpenAtom } from "@/utils/atoms/appUpdate";
import {
  startupReadySessionAtom,
  startupSessionKey,
} from "@/utils/atoms/startupReady";
import { writeErrorLog } from "@/utils/log";
import { storage } from "@/utils/mmkv";

const UPDATE_CHECK_STARTUP_FALLBACK_MS = 6_000;

/**
 * "WeaselPlex 1.8 is available." with Update and Not now (Android phone only).
 *
 * Checks when the app opens or comes back to the foreground once signed in, at most once
 * every 12 hours (Settings > Check for updates works any time). Update downloads and
 * verifies the release, then opens Android's installer. The popup waits while the player
 * or the save-account prompt is showing.
 */
export const AppUpdatePrompt: React.FC = () => {
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const signedIn = !!user;
  const startupReady = useAtomValue(startupReadySessionAtom);
  const sessionKey = startupSessionKey(api?.basePath, user?.Id);
  const pendingAccountSave = useAtomValue(pendingAccountSaveAtom);
  const playerOpen = useAtomValue(playerOpenAtom);
  const [prompt, setPrompt] = useAtom(appUpdatePromptAtom);
  const { checkOnOpen } = useAppUpdate();
  const awaitingPermission = useRef(false);
  const initialCheckSessionRef = useRef<string | null>(null);
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const downloading = prompt?.percent != null;

  /** Sends the user to allow "Install unknown apps"; the popup resumes on return. */
  const requestInstallPermission = useCallback(() => {
    if (AppUpdater?.openInstallPermissionSettings()) {
      awaitingPermission.current = true;
      // Android can restart the app when the permission is granted; clearing the
      // timestamp brings the popup back if that happens.
      storage.remove(UPDATE_PROMPT_SHOWN_AT_KEY);
    } else {
      toast.error(t("app_update.allow_installs"));
    }
  }, [t]);

  const download = useCallback(async () => {
    if (!AppUpdater) return;
    try {
      await AppUpdater.downloadUpdate();
    } catch (error) {
      // The native module forgets the checked release if Android restarted the app.
      if (errorCode(error) !== "ERR_UPDATE_STALE") throw error;
      const result = await AppUpdater.checkForUpdate();
      if (result.status !== "available") throw error;
      await AppUpdater.downloadUpdate();
    }
  }, []);

  const startUpdate = useCallback(async () => {
    const current = promptRef.current;
    if (!AppUpdater || !current || current.percent != null) return;
    // Ask before downloading: Android can restart the app when the permission is
    // granted, which would kill a download in progress.
    if (!AppUpdater.canInstallPackages()) {
      requestInstallPermission();
      return;
    }
    storage.set(UPDATE_PROMPT_SHOWN_AT_KEY, Date.now());
    setPrompt({ ...current, percent: 0 });
    const subscription = AppUpdater.addListener(
      "onDownloadProgress",
      ({ downloadedBytes, totalBytes }) =>
        setPrompt((p) =>
          p
            ? { ...p, percent: downloadPercent(downloadedBytes, totalBytes) }
            : p,
        ),
    );
    try {
      await download();
      if ((await AppUpdater.installUpdate()) === "needsPermission") {
        requestInstallPermission();
      }
      setPrompt(null);
    } catch (error) {
      const code = errorCode(error);
      if (code !== "ERR_UPDATE_CANCELLED") {
        writeErrorLog(
          `App update failed (${code}): ${(error as Error)?.message}`,
        );
        toast.error(
          t(
            code === "ERR_UPDATE_SECURITY"
              ? "app_update.unverified"
              : "app_update.failed",
          ),
        );
      }
      setPrompt(null);
    } finally {
      subscription.remove();
    }
  }, [download, requestInstallPermission, setPrompt, t]);

  const startUpdateRef = useRef(startUpdate);
  startUpdateRef.current = startUpdate;

  // Initial per-session update check: gate behind startupReady (or 6s fallback)
  // + InteractionManager.runAfterInteractions so PackageManager/TLS/RSA never
  // contend with home-cold.
  useEffect(() => {
    if (!AppUpdater || Platform.isTV) return;
    if (!signedIn || !sessionKey) {
      initialCheckSessionRef.current = null;
      return;
    }
    if (initialCheckSessionRef.current === sessionKey) return;

    let cancelled = false;
    let interaction:
      | ReturnType<typeof InteractionManager.runAfterInteractions>
      | undefined;

    const scheduleCheck = () => {
      if (cancelled || initialCheckSessionRef.current === sessionKey) return;
      interaction = InteractionManager.runAfterInteractions(() => {
        if (cancelled || initialCheckSessionRef.current === sessionKey) return;
        initialCheckSessionRef.current = sessionKey;
        if (!promptRef.current) void checkOnOpen();
      });
    };

    if (startupReady === sessionKey) {
      scheduleCheck();
      return () => {
        cancelled = true;
        interaction?.cancel();
      };
    }

    const timer = setTimeout(scheduleCheck, UPDATE_CHECK_STARTUP_FALLBACK_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      interaction?.cancel();
    };
  }, [signedIn, sessionKey, startupReady, checkOnOpen]);

  // Foreground returns continue to check immediately.
  useEffect(() => {
    if (!AppUpdater || Platform.isTV || !signedIn) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      if (awaitingPermission.current) {
        // Back from "Install unknown apps" without Android restarting the app.
        awaitingPermission.current = false;
        if (AppUpdater?.canInstallPackages()) startUpdateRef.current();
        return;
      }
      if (!promptRef.current) void checkOnOpen();
    });
    return () => subscription.remove();
  }, [signedIn, checkOnOpen]);

  if (!prompt) return null;

  return (
    <ConfirmDialog
      visible={signedIn && !playerOpen && !pendingAccountSave}
      title={t("app_update.title", {
        app: Application.applicationName ?? "WeaselPlex",
        version: prompt.versionName,
      })}
      message={
        downloading
          ? t("app_update.downloading", { percent: prompt.percent })
          : null
      }
      confirmLabel={t("app_update.update")}
      cancelLabel={downloading ? t("common.cancel") : t("app_update.not_now")}
      loading={downloading}
      cancellableWhileLoading
      onConfirm={startUpdate}
      onCancel={() => {
        if (downloading) {
          AppUpdater?.cancelDownload();
        } else {
          setPrompt(null);
        }
      }}
    >
      {downloading && <KeepUpdateAwake />}
      <ReleaseNotes notes={prompt.releaseNotes} />
    </ConfirmDialog>
  );
};

// Keep the screen on through verification, including time spent at 0% and 100%.
// Unmounting releases only the updater's tag, independent of video playback.
const KeepUpdateAwake = () => {
  useKeepAwake("app-update", { suppressDeactivateWarnings: true });
  return null;
};

/** The signed release notes: a summary line, then bullets, as on WeaselPlex TV. */
const ReleaseNotes: React.FC<{ notes: readonly string[] }> = ({ notes }) => {
  const { summary, bullets } = splitReleaseNotes(notes);
  if (!summary) return null;
  return (
    <ScrollView style={{ maxHeight: 280, marginTop: 10 }}>
      <Text variant='body' style={{ fontSize: 14, lineHeight: 20 }}>
        {summary}
      </Text>
      {bullets.map((bullet) => (
        <View key={bullet} style={{ flexDirection: "row", marginTop: 6 }}>
          <Text
            variant='body'
            muted
            style={{ width: 14, fontSize: 13, lineHeight: 18 }}
          >
            •
          </Text>
          <Text
            variant='body'
            muted
            style={{ flex: 1, fontSize: 13, lineHeight: 18 }}
          >
            {bullet}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
};
