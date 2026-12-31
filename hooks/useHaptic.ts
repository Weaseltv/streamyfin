import { Platform } from "react-native";
import { effectiveSettingsAtom } from "@/utils/atoms/settings";
import { store } from "@/utils/store";

const noHaptic = () => {};
const Haptics =
  !Platform.isTV && Platform.OS !== "web" ? require("expo-haptics") : null;

export type HapticFeedbackType = "light" | "selection" | "success" | "error";

const isHapticDisabled = () =>
  store.get(effectiveSettingsAtom).disableHapticFeedback;

const createImpactHandler = (type: unknown) => {
  if (!Haptics || !type) return noHaptic;
  return () => {
    if (isHapticDisabled()) return;
    return Haptics.impactAsync(type);
  };
};

const createNotificationHandler = (type: unknown) => {
  if (!Haptics || !type) return noHaptic;
  return () => {
    if (isHapticDisabled()) return;
    return Haptics.notificationAsync(type);
  };
};

const HAPTIC_HANDLERS: Record<HapticFeedbackType, () => void> = !Haptics
  ? {
      light: noHaptic,
      selection: noHaptic,
      success: noHaptic,
      error: noHaptic,
    }
  : {
      light: createImpactHandler(Haptics.ImpactFeedbackStyle.Light),
      selection: () => {
        if (isHapticDisabled()) return;
        return Haptics.selectionAsync();
      },
      success: createNotificationHandler(
        Haptics.NotificationFeedbackType.Success,
      ),
      error: createNotificationHandler(Haptics.NotificationFeedbackType.Error),
    };

export const useHaptic = (feedbackType: HapticFeedbackType = "selection") =>
  HAPTIC_HANDLERS[feedbackType] ?? noHaptic;
