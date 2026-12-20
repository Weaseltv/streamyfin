import { useAtomValue } from "jotai";
import type React from "react";
import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View, type ViewProps } from "react-native";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import DisabledSetting from "@/components/settings/DisabledSetting";
import {
  pluginSettingsAtom,
  useSetting,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";

/**
 * The values a picker offers in place of a −/+ stepper: the stepper's
 * range in its steps, plus the current value when it is off the steps
 * (an older build or the server plugin may have set it).
 */
export const stepPickerValues = (
  min: number,
  max: number,
  step: number,
  current: number | undefined,
): number[] => {
  const values: number[] = [];
  for (let v = min; v <= max; v += step) values.push(v);
  if (current !== undefined && !values.includes(current)) {
    values.push(current);
    values.sort((a, b) => a - b);
  }
  return values;
};

// The range the skip-length stepper allowed. 0 doesn't turn skipping off
// (the iPhone player still skips 1 second), so it reads "0 seconds".
const SKIP_MIN = 0;
const SKIP_MAX = 60;
const SKIP_STEP = 5;

interface Props extends ViewProps {}

export const MediaToggles: React.FC<Props> = memo(function MediaToggles({
  ...props
}) {
  const { t } = useTranslation();

  const forwardSkipTime = useSetting("forwardSkipTime");
  const rewindSkipTime = useSetting("rewindSkipTime");
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const updateSettings = useUpdateSettings();

  const disabled = useMemo(
    () =>
      pluginSettings?.forwardSkipTime?.locked === true &&
      pluginSettings?.rewindSkipTime?.locked === true,
    [pluginSettings],
  );

  const forwardLocked = pluginSettings?.forwardSkipTime?.locked === true;
  const rewindLocked = pluginSettings?.rewindSkipTime?.locked === true;

  const secondsLabel = (count: number) =>
    t("home.settings.media_controls.seconds_count", { count });

  const getForwardGroups = useCallback(
    () => [
      {
        options: stepPickerValues(
          SKIP_MIN,
          SKIP_MAX,
          SKIP_STEP,
          forwardSkipTime,
        ).map((seconds) => ({
          type: "radio" as const,
          label: t("home.settings.media_controls.seconds_count", {
            count: seconds,
          }),
          value: seconds,
          selected: seconds === forwardSkipTime,
          onPress: () => updateSettings({ forwardSkipTime: seconds }),
        })),
      },
    ],
    [forwardSkipTime, t, updateSettings],
  );

  const getRewindGroups = useCallback(
    () => [
      {
        options: stepPickerValues(
          SKIP_MIN,
          SKIP_MAX,
          SKIP_STEP,
          rewindSkipTime,
        ).map((seconds) => ({
          type: "radio" as const,
          label: t("home.settings.media_controls.seconds_count", {
            count: seconds,
          }),
          value: seconds,
          selected: seconds === rewindSkipTime,
          onPress: () => updateSettings({ rewindSkipTime: seconds }),
        })),
      },
    ],
    [rewindSkipTime, t, updateSettings],
  );

  return (
    <DisabledSetting disabled={disabled} {...props}>
      <ListGroup title={t("home.settings.media_controls.media_controls_title")}>
        <ListItem
          stackControlOnCompact
          title={t("home.settings.media_controls.forward_skip_length")}
          disabled={forwardLocked}
        >
          {/* A locked setting keeps its value but can't be opened, as the
              stepper it replaces couldn't be pressed. */}
          <View pointerEvents={forwardLocked ? "none" : "auto"}>
            <PlatformDropdown
              getGroups={getForwardGroups}
              triggerLabel={secondsLabel(forwardSkipTime)}
              title={t("home.settings.media_controls.forward_skip_length")}
            />
          </View>
        </ListItem>

        <ListItem
          stackControlOnCompact
          title={t("home.settings.media_controls.rewind_length")}
          disabled={rewindLocked}
        >
          <View pointerEvents={rewindLocked ? "none" : "auto"}>
            <PlatformDropdown
              getGroups={getRewindGroups}
              triggerLabel={secondsLabel(rewindSkipTime)}
              title={t("home.settings.media_controls.rewind_length")}
            />
          </View>
        </ListItem>
      </ListGroup>
    </DisabledSetting>
  );
});
