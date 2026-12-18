import { useAtomValue } from "jotai";
import type React from "react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import { stepPickerValues } from "@/components/settings/MediaToggles";
import {
  effectiveSettingsAtom,
  type MpvCacheMode,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

const CACHE_MODE_OPTIONS: { key: string; value: MpvCacheMode }[] = [
  { key: "home.settings.buffer.cache_auto", value: "auto" },
  { key: "home.settings.buffer.cache_yes", value: "yes" },
  { key: "home.settings.buffer.cache_no", value: "no" },
];

export const MpvBufferSettings: React.FC = () => {
  const settings = useAtomValue(effectiveSettingsAtom);
  const updateSettings = useUpdateSettings();
  const { t } = useTranslation();

  const cacheMode = settings.mpvCacheEnabled ?? "auto";
  const bufferSeconds = settings.mpvCacheSeconds ?? 10;
  const maxBytes = settings.mpvDemuxerMaxBytes ?? 150;
  const maxBackBytes = settings.mpvDemuxerMaxBackBytes ?? 50;

  const getCacheModeGroups = useCallback(
    () => [
      {
        options: CACHE_MODE_OPTIONS.map((option) => ({
          type: "radio" as const,
          label: t(option.key),
          value: option.value,
          selected: option.value === cacheMode,
          onPress: () => updateSettings({ mpvCacheEnabled: option.value }),
        })),
      },
    ],
    [cacheMode, t, updateSettings],
  );

  const currentCacheModeLabel = useMemo(() => {
    const option = CACHE_MODE_OPTIONS.find((o) => o.value === cacheMode);
    return option ? t(option.key) : t("home.settings.buffer.cache_auto");
  }, [cacheMode, t]);

  // Pickers in place of the −/+ steppers, over the same ranges and steps.
  const getBufferSecondsGroups = useCallback(
    () => [
      {
        options: stepPickerValues(5, 120, 5, bufferSeconds).map((seconds) => ({
          type: "radio" as const,
          label: t("home.settings.media_controls.seconds_count", {
            count: seconds,
          }),
          value: seconds,
          selected: seconds === bufferSeconds,
          onPress: () => updateSettings({ mpvCacheSeconds: seconds }),
        })),
      },
    ],
    [bufferSeconds, t, updateSettings],
  );

  const getMaxBytesGroups = useCallback(
    () => [
      {
        options: stepPickerValues(50, 500, 25, maxBytes).map((mb) => ({
          type: "radio" as const,
          label: `${mb} MB`,
          value: mb,
          selected: mb === maxBytes,
          onPress: () => updateSettings({ mpvDemuxerMaxBytes: mb }),
        })),
      },
    ],
    [maxBytes, updateSettings],
  );

  const getMaxBackBytesGroups = useCallback(
    () => [
      {
        options: stepPickerValues(25, 200, 25, maxBackBytes).map((mb) => ({
          type: "radio" as const,
          label: `${mb} MB`,
          value: mb,
          selected: mb === maxBackBytes,
          onPress: () => updateSettings({ mpvDemuxerMaxBackBytes: mb }),
        })),
      },
    ],
    [maxBackBytes, updateSettings],
  );

  return (
    <ListGroup title={t("home.settings.buffer.title")}>
      <ListItem
        stackControlOnCompact
        title={t("home.settings.buffer.cache_mode")}
      >
        <PlatformDropdown
          getGroups={getCacheModeGroups}
          triggerLabel={currentCacheModeLabel}
          title={t("home.settings.buffer.cache_mode")}
        />
      </ListItem>

      <ListItem
        stackControlOnCompact
        title={t("home.settings.buffer.buffer_duration")}
      >
        <PlatformDropdown
          getGroups={getBufferSecondsGroups}
          triggerLabel={t("home.settings.media_controls.seconds_count", {
            count: bufferSeconds,
          })}
          title={t("home.settings.buffer.buffer_duration")}
        />
      </ListItem>

      <ListItem
        stackControlOnCompact
        title={t("home.settings.buffer.max_cache_size")}
      >
        <PlatformDropdown
          getGroups={getMaxBytesGroups}
          triggerLabel={`${maxBytes} MB`}
          title={t("home.settings.buffer.max_cache_size")}
        />
      </ListItem>

      <ListItem
        stackControlOnCompact
        title={t("home.settings.buffer.max_backward_cache")}
      >
        <PlatformDropdown
          getGroups={getMaxBackBytesGroups}
          triggerLabel={`${maxBackBytes} MB`}
          title={t("home.settings.buffer.max_backward_cache")}
        />
      </ListItem>
    </ListGroup>
  );
};
