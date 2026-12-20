import type React from "react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import {
  type MpvVoDriver,
  useSetting,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

const VO_DRIVER_OPTIONS: { key: string; value: MpvVoDriver }[] = [
  { key: "home.settings.vo_driver.gpu_next", value: "gpu-next" },
  { key: "home.settings.vo_driver.gpu", value: "gpu" },
];

const MpvVoSettingsAndroid: React.FC = () => {
  const mpvVoDriver = useSetting("mpvVoDriver") ?? "gpu-next";
  const updateSettings = useUpdateSettings();
  const { t } = useTranslation();

  const getVoDriverOptions = useCallback(
    () => [
      {
        options: VO_DRIVER_OPTIONS.map((option) => ({
          type: "radio" as const,
          label: t(option.key),
          value: option.value,
          selected: option.value === mpvVoDriver,
          onPress: () => updateSettings({ mpvVoDriver: option.value }),
        })),
      },
    ],
    [mpvVoDriver, t, updateSettings],
  );

  const selectedOption = VO_DRIVER_OPTIONS.find((o) => o.value === mpvVoDriver);
  const currentVoDriverLabel = selectedOption
    ? t(selectedOption.key)
    : t("home.settings.vo_driver.gpu_next");

  return (
    <ListGroup title={t("home.settings.vo_driver.title")}>
      <ListItem
        stackControlOnCompact
        title={t("home.settings.vo_driver.vo_mode")}
      >
        <PlatformDropdown
          getGroups={getVoDriverOptions}
          triggerLabel={currentVoDriverLabel}
          title={t("home.settings.vo_driver.vo_mode")}
        />
      </ListItem>
    </ListGroup>
  );
};

export const MpvVoSettings: React.FC = () => {
  // Only show on Android
  if (Platform.OS !== "android") return null;

  return <MpvVoSettingsAndroid />;
};
