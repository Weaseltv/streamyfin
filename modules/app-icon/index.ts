import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface AppIconStatus {
  supported: boolean;
  /** Name of the alternate icon in use, or null for the regular icon. */
  current: string | null;
  /** The app is in front and nothing is presented over it. */
  clear: boolean;
}

export interface AppIconModule {
  getStatus(): Promise<AppIconStatus>;
  /** null is the regular icon. */
  setIcon(name: string | null): Promise<void>;
}

/** iPhone and iPad only; null everywhere else. */
export const AppIcon =
  Platform.OS === "ios" && !Platform.isTV
    ? requireOptionalNativeModule<AppIconModule>("AppIcon")
    : null;
