import { Ionicons } from "@expo/vector-icons";
import { useAtomValue, useSetAtom } from "jotai";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppState, Linking, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/common/Text";
import {
  SETTINGS_PAGE_PADDING,
  SETTINGS_SECTION_GAP,
  SettingsCard,
  SettingsIconTile,
  SettingsPrimaryButton,
  SettingsScrollPage,
} from "@/components/settings/SettingsLook";
import { NeonBoard } from "@/constants/Colors";
import { glowRule, Scrims } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { useHaptic } from "@/hooks/useHaptic";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useAccent } from "@/utils/atoms/pageAccent";
import { quickConnectCodeEntryRequestAtom } from "@/utils/atoms/quickConnect";
import { useNavTimingStage } from "@/utils/navTiming";
import {
  authorizeQuickConnectCode,
  extractQuickConnectCode,
} from "@/utils/quickConnect/code";

type ScreenState =
  | "scanning"
  | "no-permission"
  | "authorizing"
  | "success"
  | "error";

type ExpoCameraModule = typeof import("expo-camera");

let cachedExpoCamera: ExpoCameraModule | null | undefined;

export function getExpoCamera(): ExpoCameraModule | null {
  if (Platform.isTV) return null;
  if (cachedExpoCamera === undefined) {
    cachedExpoCamera = require("expo-camera") as ExpoCameraModule;
  }
  return cachedExpoCamera;
}

// iOS terminates the process if camera permission is revoked in System Settings,
// so an in-process granted flag cannot go stale on iOS.
// On Android, permission can be revoked in System Settings while backgrounded,
// so we cache `granted === true` ONLY for the current active foreground session
// and clear it immediately whenever `AppState` leaves `"active"`. Pre-warming
// is strictly read-only (`getCameraPermissionsAsync`, never prompting), so
// `<CameraView>` only mounts on frame 1 when permission is already granted and
// Android's black-camera-after-Allow bug can never occur.
let cachedCameraPermissionGranted = false;
let androidAppStateSubscribed = false;

function ensureAndroidAppStateReset(): void {
  if (Platform.OS !== "android" || androidAppStateSubscribed) return;
  androidAppStateSubscribed = true;
  AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      cachedCameraPermissionGranted = false;
    }
  });
}

export function isCameraPermissionCached(): boolean {
  if (Platform.isTV) return false;
  if (Platform.OS === "android" && AppState.currentState !== "active") {
    cachedCameraPermissionGranted = false;
    return false;
  }
  return cachedCameraPermissionGranted;
}

export function markCameraPermissionGranted(granted: boolean): void {
  if (Platform.isTV) return;
  if (Platform.OS === "android") {
    ensureAndroidAppStateReset();
    cachedCameraPermissionGranted =
      granted && AppState.currentState === "active";
    return;
  }
  if (Platform.OS === "ios") {
    cachedCameraPermissionGranted = granted;
  }
}

/**
 * Read-only camera permission pre-warm (NEVER prompts) so `<CameraView>` can
 * mount on frame 1 when the scanner opens if permission is already granted.
 * On Android the cache is scoped to the current active foreground session and
 * cleared whenever `AppState` leaves `"active"`. No-op on TV.
 */
export function prewarmCameraPermission(): void {
  if (Platform.isTV || isCameraPermissionCached()) {
    return;
  }
  if (Platform.OS === "android") {
    if (AppState.currentState !== "active") return;
    ensureAndroidAppStateReset();
  } else if (Platform.OS !== "ios") {
    return;
  }
  const cameraModule = getExpoCamera();
  if (!cameraModule) return;
  void cameraModule.Camera.getCameraPermissionsAsync()
    .then((permission) => {
      if (permission.granted) {
        markCameraPermissionGranted(true);
      }
    })
    .catch(() => undefined);
}

// Keep legacy iOS-named aliases exported for callers outside this module.
export const isIosCameraPermissionCached = isCameraPermissionCached;
export const markIosCameraPermissionGranted = markCameraPermissionGranted;
export const prewarmIosCameraPermission = prewarmCameraPermission;

/**
 * Full-screen camera that reads the Quick Connect QR code a TV shows on its
 * sign-in screen and authorizes it with the signed-in account. The
 * six-digit entry stays in the Quick Connect sheet as the fallback.
 */
export const QuickConnectScanScreen: React.FC = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const accent = useAccent();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const successHaptic = useHaptic("success");
  const errorHaptic = useHaptic("error");
  const requestCodeEntry = useSetAtom(quickConnectCodeEntryRequestAtom);

  const ExpoCamera = getExpoCamera();
  const CameraView = ExpoCamera?.CameraView;

  const [screenState, setScreenState] = useState<ScreenState>("scanning");
  // Mount `<CameraView>` on frame 1 only when read-only permission was already
  // confirmed granted in this active foreground session (prevents Android's
  // black-camera-after-Allow bug while avoiding redundant permission round-trips).
  const [cameraPermissionGranted, setCameraPermissionGranted] = useState(() =>
    isCameraPermissionCached(),
  );
  const [cameraReady, setCameraReady] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // The camera keeps firing while a frame is in view; only the first read
  // goes through.
  const busyRef = useRef(false);

  useNavTimingStage("quick-connect-scan", "page", "content", true);
  useNavTimingStage(
    "quick-connect-scan",
    "page",
    "full",
    cameraReady || screenState === "no-permission" || !CameraView,
  );

  useEffect(() => {
    if (!ExpoCamera) return;
    let mounted = true;
    // Mount the native camera on Android only after permission resolves. A camera
    // mounted before Android's permission prompt stays black after Allow.
    const checkPermission = async () => {
      try {
        let permission = await ExpoCamera.Camera.getCameraPermissionsAsync();
        if (!mounted) return;
        if (!permission.granted) {
          permission = await ExpoCamera.Camera.requestCameraPermissionsAsync();
        }
        if (!mounted) return;
        markCameraPermissionGranted(permission.granted);
        setCameraPermissionGranted(permission.granted);
        if (!permission.granted) setScreenState("no-permission");
      } catch {
        if (mounted) {
          markCameraPermissionGranted(false);
          setCameraPermissionGranted(false);
          setScreenState("no-permission");
        }
      }
    };
    void checkPermission();
    return () => {
      mounted = false;
    };
  }, [ExpoCamera]);

  const handleCameraReady = useCallback(() => {
    setCameraReady(true);
  }, []);

  const fail = useCallback(
    (message: string) => {
      errorHaptic();
      setErrorMessage(message);
      setScreenState("error");
    },
    [errorHaptic],
  );

  const handleBarCodeScanned = useCallback(
    async ({ data }: { data: string }) => {
      if (busyRef.current) return;
      busyRef.current = true;

      const code = extractQuickConnectCode(data);
      if (!code) {
        fail(t("home.settings.quick_connect.invalid_qr"));
        return;
      }
      if (!api) {
        fail(t("home.settings.quick_connect.invalid_code"));
        return;
      }

      setScreenState("authorizing");
      const ok = await authorizeQuickConnectCode(api, user?.Id, code);
      if (ok) {
        successHaptic();
        setScreenState("success");
      } else {
        fail(t("home.settings.quick_connect.code_rejected"));
      }
    },
    [api, user?.Id, fail, successHaptic, t],
  );

  const handleScanAgain = useCallback(() => {
    setErrorMessage(null);
    busyRef.current = false;
    setScreenState("scanning");
  }, []);

  const handleDone = useCallback(() => {
    router.back();
  }, [router]);

  // Back to settings, where the Quick Connect sheet reopens on the code step.
  const handleTypeCodeInstead = useCallback(() => {
    requestCodeEntry(true);
    router.back();
  }, [requestCodeEntry, router]);

  if (screenState === "no-permission") {
    return (
      <ScanStatus
        icon='camera-outline'
        title={t("companion_login.error_permission_denied")}
      >
        <SettingsPrimaryButton
          label={t("companion_login.open_settings")}
          icon='settings-outline'
          onPress={() => Linking.openSettings()}
        />
        <SecondaryButton
          label={t("companion_login.done")}
          onPress={handleDone}
        />
      </ScanStatus>
    );
  }

  if (screenState === "success") {
    return (
      <ScanStatus
        icon='checkmark-circle-outline'
        title={t("home.settings.quick_connect.quick_connect_authorized")}
        detail={t("home.settings.quick_connect.tv_signed_in")}
      >
        <SettingsPrimaryButton
          label={t("companion_login.done")}
          icon='checkmark'
          onPress={handleDone}
        />
      </ScanStatus>
    );
  }

  if (screenState === "error") {
    return (
      <ScanStatus
        icon='alert-circle-outline'
        tint={NeonBoard.red}
        title={t("home.settings.quick_connect.error")}
        detail={errorMessage}
      >
        <SettingsPrimaryButton
          label={t("companion_login.scan_again")}
          icon='scan-outline'
          onPress={handleScanAgain}
        />
        <SecondaryButton
          label={t("companion_login.done")}
          onPress={handleDone}
        />
      </ScanStatus>
    );
  }

  if (screenState === "authorizing") {
    return (
      <ScanStatus
        icon='hourglass-outline'
        title={t("home.settings.quick_connect.authorizing")}
      />
    );
  }

  if (!CameraView) {
    // Builds without the camera module: nothing to scan with.
    return (
      <ScanStatus
        icon='camera-outline'
        title={t("home.settings.quick_connect.camera_unavailable")}
      >
        <SecondaryButton
          label={t("companion_login.done")}
          onPress={handleDone}
        />
      </ScanStatus>
    );
  }

  // The camera fills the screen under the Settings heading; the frame, the
  // instructions and the code fallback sit over a flat scrim.
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: NeonBoard.video,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {cameraPermissionGranted && (
        <CameraView
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
          }}
          onCameraReady={handleCameraReady}
          onBarcodeScanned={handleBarCodeScanned}
          barcodeScannerSettings={{
            barcodeTypes: ["qr"],
          }}
        />
      )}

      {/* Flat stage scrim over the camera */}
      <View
        className='absolute inset-0'
        style={{ backgroundColor: Scrims.modal }}
      />

      {/* Center scan area: a square yellow frame with a glow */}
      <View
        style={{
          alignSelf: "stretch",
          alignItems: "center",
          paddingHorizontal: SETTINGS_PAGE_PADDING,
          paddingBottom: insets.bottom,
        }}
      >
        <View
          style={[
            {
              height: 250,
              width: 250,
              borderWidth: 2,
              borderColor: accent,
              borderRadius: 18,
            },
            glowRule(accent),
          ]}
        />

        <Text
          variant='settingsLabel'
          style={{ marginTop: 24, textAlign: "center" }}
        >
          {t("companion_login.align_qr")}
        </Text>

        <Text
          variant='meta'
          muted
          style={{ marginTop: 8, textAlign: "center" }}
        >
          {t("home.settings.quick_connect.scan_hint")}
        </Text>

        <View style={{ alignSelf: "stretch", marginTop: 24 }}>
          <SecondaryButton
            label={t("home.settings.quick_connect.type_code_instead")}
            icon='keypad-outline'
            onPress={handleTypeCodeInstead}
          />
        </View>
      </View>
    </View>
  );
};

/**
 * A scan result or problem on the Settings stage: one panel with an icon
 * tile, the message and grey detail, and the actions under it.
 */
const ScanStatus: React.FC<
  React.PropsWithChildren<{
    icon: keyof typeof Ionicons.glyphMap;
    title: string;
    detail?: string | null;
    tint?: string;
  }>
> = ({ icon, title, detail, tint = NeonBoard.settings, children }) => (
  <SettingsScrollPage
    contentContainerStyle={{ paddingTop: SETTINGS_SECTION_GAP }}
  >
    <SettingsCard
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 14,
        padding: 16,
      }}
    >
      <SettingsIconTile icon={icon} color={tint} />
      <View style={{ flex: 1, minWidth: 0, gap: 4, paddingTop: 5 }}>
        <Text
          variant='settingsLabel'
          style={tint === NeonBoard.red ? { color: NeonBoard.red } : null}
        >
          {title}
        </Text>
        {detail ? (
          <Text variant='meta' muted>
            {detail}
          </Text>
        ) : null}
      </View>
    </SettingsCard>
    {children ? (
      <View style={{ gap: 12, paddingTop: 20 }}>{children}</View>
    ) : null}
  </SettingsScrollPage>
);

/**
 * The second action beside `SettingsPrimaryButton`: a Settings panel with a
 * yellow border and yellow label, so the filled button stays the main one.
 */
const SecondaryButton: React.FC<{
  label: string;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
}> = ({ label, onPress, icon }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole='button'
    accessibilityLabel={label}
    style={({ pressed }) => ({
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      minHeight: 56,
      paddingHorizontal: 18,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: NeonBoard.settingsBorder,
      backgroundColor: NeonBoard.settingsPanel,
      opacity: pressed ? 0.8 : 1,
    })}
  >
    {icon ? (
      <Ionicons name={icon} size={22} color={NeonBoard.settings} />
    ) : null}
    <Text
      variant='settingsLabel'
      accent={NeonBoard.settings}
      style={{ textAlign: "center", flexShrink: 1 }}
    >
      {label}
    </Text>
  </Pressable>
);
