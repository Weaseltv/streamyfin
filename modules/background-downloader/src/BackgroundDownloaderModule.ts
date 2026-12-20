import { requireNativeModule } from "expo-modules-core";
import type { BackgroundDownloaderModuleType } from "./BackgroundDownloader.types";

let cachedModule: BackgroundDownloaderModuleType | null = null;

function getNativeModule(): BackgroundDownloaderModuleType {
  if (!cachedModule) {
    cachedModule = requireNativeModule<BackgroundDownloaderModuleType>(
      "BackgroundDownloader",
    );
  }
  return cachedModule;
}

const BackgroundDownloaderModule: BackgroundDownloaderModuleType = {
  startDownload(url, destinationPath, metadata, headers) {
    return getNativeModule().startDownload(
      url,
      destinationPath,
      metadata,
      headers,
    );
  },
  enqueueDownload(url, destinationPath, metadata, headers) {
    return getNativeModule().enqueueDownload(
      url,
      destinationPath,
      metadata,
      headers,
    );
  },
  cancelDownload(taskId) {
    getNativeModule().cancelDownload(taskId);
  },
  cancelQueuedDownload(url) {
    getNativeModule().cancelQueuedDownload(url);
  },
  cancelAllDownloads() {
    getNativeModule().cancelAllDownloads();
  },
  getActiveDownloads() {
    return getNativeModule().getActiveDownloads();
  },
  setLiveActivityEnabled(enabled) {
    getNativeModule().setLiveActivityEnabled?.(enabled);
  },
  getLiveActivityDirectory() {
    return getNativeModule().getLiveActivityDirectory?.() ?? null;
  },
  addListener(eventName, listener) {
    return getNativeModule().addListener(eventName, listener);
  },
};

export default BackgroundDownloaderModule;
