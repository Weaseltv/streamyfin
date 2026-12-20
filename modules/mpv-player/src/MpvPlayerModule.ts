import { NativeModule, requireNativeModule } from "expo";

import { MpvPlayerModuleEvents } from "./MpvPlayer.types";

declare class MpvPlayerModule extends NativeModule<MpvPlayerModuleEvents> {
  hello(): string;
  setValueAsync(value: string): Promise<void>;
  /**
   * Whether this device has a hardware AV1 decoder (`VTIsHardwareDecodeSupported`).
   *
   * **iOS/tvOS only** — not implemented on Android. Prefer
   * `supportsAv1HardwareDecode` from `@/utils/profiles/codecSupport`, which
   * handles the platform and older-binary cases.
   */
  supportsAv1HardwareDecode(): boolean;
}

let cachedModule: MpvPlayerModule | null = null;

function getMpvPlayerModule(): MpvPlayerModule {
  if (!cachedModule) {
    cachedModule = requireNativeModule<MpvPlayerModule>("MpvPlayer");
  }
  return cachedModule;
}

// Lazily loads the native module object from JSI on first property access.
const LazyMpvPlayerModule = new Proxy({} as MpvPlayerModule, {
  get(_target, prop) {
    const mod = getMpvPlayerModule();
    const value = Reflect.get(mod, prop, mod);
    return typeof value === "function" ? value.bind(mod) : value;
  },
});

export default LazyMpvPlayerModule;
