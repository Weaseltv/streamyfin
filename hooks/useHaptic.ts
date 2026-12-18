import { Platform } from "react-native";
import { effectiveSettingsAtom } from "@/utils/atoms/settings";
import { store } from "@/utils/store";

const noHaptic = () => {};
const Haptics =
  !Platform.isTV && Platform.OS !== "web" ? require("expo-haptics") : null;

export type HapticFeedbackType =
  | "light"
  | "medium"
  | "heavy"
  | "selection"
  | "success"
  | "warning"
  | "error";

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
      medium: noHaptic,
      heavy: noHaptic,
      selection: noHaptic,
      success: noHaptic,
      warning: noHaptic,
      error: noHaptic,
    }
  : {
      light: createImpactHandler(Haptics.ImpactFeedbackStyle.Light),
      medium: createImpactHandler(Haptics.ImpactFeedbackStyle.Medium),
      heavy: createImpactHandler(Haptics.ImpactFeedbackStyle.Heavy),
      selection: () => {
        if (isHapticDisabled()) return;
        return Haptics.selectionAsync();
      },
      success: createNotificationHandler(
        Haptics.NotificationFeedbackType.Success,
      ),
      warning: createNotificationHandler(
        Haptics.NotificationFeedbackType.Warning,
      ),
      error: createNotificationHandler(Haptics.NotificationFeedbackType.Error),
    };

export const useHaptic = (feedbackType: HapticFeedbackType = "selection") =>
  HAPTIC_HANDLERS[feedbackType] ?? noHaptic;
