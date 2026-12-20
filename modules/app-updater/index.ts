import { type EventSubscription, requireNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

export type UpdateCheckResult =
  | {
      /** `ahead`: this build is newer than the published one (a test build). */
      status: "available" | "upToDate" | "ahead";
      versionName: string;
      versionCode: number;
      apkSizeBytes: number;
      /** From the signed manifest: a one-line summary, then one entry per bullet. */
      releaseNotes: string[];
    }
  | { status: "notPublished" }
  /** Not the signed WeaselPlex release (e.g. a development build). */
  | { status: "unsupported"; reason: "package" | "signer" };

export interface DownloadProgressEvent {
  downloadedBytes: number;
  totalBytes: number;
}

/** Error codes the native module rejects with. */
export type AppUpdaterErrorCode =
  | "ERR_UPDATE_CANCELLED"
  | "ERR_UPDATE_NETWORK"
  | "ERR_UPDATE_SECURITY"
  | "ERR_UPDATE_STALE";

interface AppUpdaterNativeModule {
  /** Fetches and verifies the signed stable channel on theweasel.tv. */
  checkForUpdate(): Promise<UpdateCheckResult>;
  /** Downloads and verifies the release found by the last check. */
  downloadUpdate(): Promise<void>;
  cancelDownload(): void;
  /** Whether "Install unknown apps" is allowed for WeaselPlex. */
  canInstallPackages(): boolean;
  /** False when no settings screen could be opened. */
  openInstallPermissionSettings(): boolean;
  /** Opens Android's installer for the downloaded APK. */
  installUpdate(): Promise<"installer" | "needsPermission">;
  addListener(
    eventName: "onDownloadProgress",
    listener: (event: DownloadProgressEvent) => void,
  ): EventSubscription;
}

// Android phone only: iOS updates through TestFlight, and WeaselPlex TV is the
// separate Wholphin app with its own updater. Null elsewhere. On Android phone,
// resolve the native module lazily on first method call so cold boot skips JSI
// decoration until update checks actually run.
let cachedModule: AppUpdaterNativeModule | null | undefined;
function getNativeModule(): AppUpdaterNativeModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule = requireNativeModule<AppUpdaterNativeModule>("AppUpdater");
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

const AppUpdater: AppUpdaterNativeModule | null =
  Platform.OS === "android" && !Platform.isTV
    ? {
        checkForUpdate: async () => {
          const mod = getNativeModule();
          return mod
            ? mod.checkForUpdate()
            : { status: "unsupported", reason: "package" };
        },
        downloadUpdate: async () => {
          const mod = getNativeModule();
          if (!mod) throw new Error("AppUpdater native module is unavailable");
          return mod.downloadUpdate();
        },
        cancelDownload: () => {
          getNativeModule()?.cancelDownload();
        },
        canInstallPackages: () =>
          getNativeModule()?.canInstallPackages() ?? false,
        openInstallPermissionSettings: () =>
          getNativeModule()?.openInstallPermissionSettings() ?? false,
        installUpdate: async () => {
          const mod = getNativeModule();
          if (!mod) throw new Error("AppUpdater native module is unavailable");
          return mod.installUpdate();
        },
        addListener: (eventName, listener) =>
          getNativeModule()?.addListener(eventName, listener) ?? {
            remove: () => {},
          },
      }
    : null;

export default AppUpdater;

export const errorCode = (error: unknown): string | undefined =>
  (error as { code?: string } | null)?.code;
