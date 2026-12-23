import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { InteractionManager, Platform, View } from "react-native";
import { toast } from "sonner-native";
import { useConfirmDialog } from "@/components/common/ConfirmDialog";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { glowProgress } from "@/constants/neon";
import { useHaptic } from "@/hooks/useHaptic";
import {
  downloadingAtom,
  useDownloadActions,
} from "@/providers/DownloadProvider";
import { ListItem } from "../list/ListItem";
import {
  SettingsCard,
  SettingsDivider,
  SettingsSectionLabel,
} from "./SettingsLook";

const INK = NeonBoard.settings;

/**
 * STORAGE, as in the WeaselTV app's Settings: the used space at the right of
 * the label, then one panel with a 6pt yellow bar of the device's used space,
 * the App / Device split in grey, and "Delete all downloaded files" as a red
 * row that confirms through the P14 dialog.
 */
export const StorageSettings: React.FC = () => {
  const { deleteAllFiles, appSizeUsage } = useDownloadActions();
  const isDownloading = useAtomValue(downloadingAtom);
  const isFocused = useIsFocused();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirmDialog();
  const successHapticFeedback = useHaptic("success");
  const errorHapticFeedback = useHaptic("error");

  const [sizeQueryReady, setSizeQueryReady] = useState(
    () => Platform.OS !== "android",
  );

  useEffect(() => {
    if (sizeQueryReady) return;
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      if (!cancelled) setSizeQueryReady(true);
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [sizeQueryReady]);

  const { data: size } = useQuery({
    queryKey: ["appSize"],
    queryFn: async () => {
      const app = await appSizeUsage();

      return {
        appSize: app.appSize,
        total: app.total,
        remaining: app.remaining,
        used: (app.total - app.remaining) / app.total,
      };
    },
    enabled: sizeQueryReady,
    staleTime: 30 * 1000,
    // Poll only while Settings is visible and a download is actively writing.
    refetchInterval: isFocused && isDownloading ? 10 * 1000 : false,
  });

  // Downloads and other apps change the numbers while Settings is out of sight,
  // and the polling above stops before the last download's size is counted.
  useEffect(() => {
    if (!isFocused || isDownloading) return;
    void queryClient.invalidateQueries({ queryKey: ["appSize"] });
  }, [isFocused, isDownloading, queryClient]);

  const onDeleteClicked = () => {
    confirm({
      title: t("home.settings.storage.delete_all_downloaded_files_confirm"),
      message: t(
        "home.settings.storage.delete_all_downloaded_files_confirm_desc",
      ),
      confirmLabel: t("common.delete"),
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteAllFiles();
          successHapticFeedback();
        } catch (_e) {
          errorHapticFeedback();
          toast.error(t("home.settings.toasts.error_deleting_files"));
        } finally {
          // Reflect the freed space immediately instead of waiting for
          // the next poll.
          queryClient.invalidateQueries({ queryKey: ["appSize"] });
        }
      },
    });
  };

  const calculatePercentage = (value: number, total: number) => {
    return ((value / total) * 100).toFixed(2);
  };

  const usedShare = size && size.total > 0 ? size.used : 0;

  return (
    <View>
      <SettingsSectionLabel
        title={t("home.settings.storage.storage_title")}
        trailing={
          size
            ? t("home.settings.storage.size_used", {
                used: Number(size.total - size.remaining).bytesToReadable(),
                total: size.total?.bytesToReadable(),
              })
            : undefined
        }
      />
      <SettingsCard>
        <View
          style={{ paddingTop: 18, paddingHorizontal: 16, paddingBottom: 16 }}
        >
          <View
            style={{
              height: 6,
              borderRadius: 3,
              backgroundColor: NeonBoard.line2,
            }}
          >
            <View
              style={[
                {
                  height: 6,
                  borderRadius: 3,
                  width: `${Math.min(Math.max(usedShare, 0), 1) * 100}%`,
                  backgroundColor: INK,
                },
                glowProgress(INK),
              ]}
            />
          </View>
          {size ? (
            <Text variant='meta' muted style={{ marginTop: 12 }}>
              {t("home.settings.storage.app_usage", {
                usedSpace: calculatePercentage(size.appSize, size.total),
              })}
              {" · "}
              {t("home.settings.storage.device_usage", {
                availableSpace: calculatePercentage(
                  size.total - size.remaining - size.appSize,
                  size.total,
                ),
              })}
            </Text>
          ) : null}
        </View>
        {!Platform.isTV && (
          <>
            <SettingsDivider />
            <ListItem
              icon='trash-outline'
              textColor='red'
              onPress={onDeleteClicked}
              title={t("home.settings.storage.delete_all_downloaded_files")}
            />
          </>
        )}
      </SettingsCard>
      {dialog}
    </View>
  );
};
