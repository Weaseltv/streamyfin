import { Feather } from "@expo/vector-icons";
import { BottomSheetModal, BottomSheetTextInput } from "@gorhom/bottom-sheet";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useAtom } from "jotai";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  InteractionManager,
  Keyboard,
  Platform,
  Pressable,
  type TextInput,
  useWindowDimensions,
  View,
  type ViewProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NeonBoard } from "@/constants/Colors";
import { glowChip, Sizes } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { useHaptic } from "@/hooks/useHaptic";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useAccent } from "@/utils/atoms/pageAccent";
import { quickConnectCodeEntryRequestAtom } from "@/utils/atoms/quickConnect";
import { markNavStart } from "@/utils/navTiming";
import {
  authorizeQuickConnectCode,
  QUICK_CONNECT_CODE_LENGTH as CODE_LENGTH,
} from "@/utils/quickConnect/code";
import { Button } from "../Button";
import {
  NEON_MENU_SHEET_SCREEN_SHARE,
  NeonSheet,
  NeonSheetNote,
  neonMenuSheetModalProps,
} from "../common/NeonSheet";
import { Text } from "../common/Text";
import { prewarmIosCameraPermission } from "./QuickConnectScanScreen";
import {
  SettingsCard,
  SettingsPrimaryButton,
  SettingsSectionLabel,
} from "./SettingsLook";

const CELL_W = 46;
const CELL_H = 60;

/**
 * Six 46×60 `card2` cells driven by a hidden text input: filled cells take
 * a volt border with a glow, the digits are Condensed 800 30.
 */
const CodeCells: React.FC<{
  value: string;
  onChangeText: (text: string) => void;
  accent: string;
}> = ({ value, onChangeText, accent }) => {
  const inputRef = useRef<TextInput>(null);
  return (
    <Pressable
      onPress={() => inputRef.current?.focus()}
      accessibilityRole='none'
      style={{ alignItems: "center" }}
    >
      <BottomSheetTextInput
        ref={inputRef as any}
        value={value}
        onChangeText={(text) =>
          onChangeText(text.replace(/\D/g, "").slice(0, CODE_LENGTH))
        }
        keyboardType='number-pad'
        maxLength={CODE_LENGTH}
        autoFocus
        style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        {Array.from({ length: CODE_LENGTH }).map((_, i) => {
          const digit = value[i];
          const filled = Boolean(digit);
          return (
            <View
              key={i}
              style={[
                {
                  width: CELL_W,
                  height: CELL_H,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: NeonBoard.card2,
                  borderWidth: 1,
                  borderColor: filled ? accent : NeonBoard.line2,
                },
                filled ? glowChip(accent) : null,
              ]}
            >
              <Text variant='display' allowFontScaling={false}>
                {digit ?? ""}
              </Text>
            </View>
          );
        })}
      </View>
    </Pressable>
  );
};

interface SheetOpenRequest {
  id: number;
  mode: "scan" | "code";
}

const QuickConnectSheet: React.FC<{
  accent: string;
  openRequest: SheetOpenRequest;
}> = ({ accent, openRequest }) => {
  const router = useRouter();
  const [api] = useAtom(apiAtom);
  const [user] = useAtom(userAtom);
  const [quickConnectCode, setQuickConnectCode] = useState<string>("");
  // Scanning the TV's QR code is the primary path; typing the six digits is
  // the fallback behind a link.
  const [mode, setMode] = useState<"scan" | "code">(openRequest.mode);
  const bottomSheetModalRef = useRef<BottomSheetModal>(null);

  useEffect(() => {
    setQuickConnectCode("");
    setMode(openRequest.mode);
    bottomSheetModalRef.current?.present();
  }, [openRequest]);

  const successHapticFeedback = useHaptic("success");
  const errorHapticFeedback = useHaptic("error");
  const isAndroid = Platform.OS === "android";
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  // With the keyboard up the sheet grows to just under the brand row, never
  // up under the status bar (F2 on Android; the iPhone needs it too now
  // that the sheet opens at 72 %).
  const topInset = insets.top + Sizes.brandRow;
  // WeaselTV's menu height on both phones: 72 % of the screen (owner,
  // 2026-12-08: open higher, like WeaselTV's pop-ups).
  const snapPoints = useMemo(
    () => [
      Math.round(
        Math.min(
          windowHeight * NEON_MENU_SHEET_SCREEN_SHARE,
          windowHeight - topInset,
        ),
      ),
    ],
    [windowHeight, topInset],
  );
  // The sheet closes with its keyboard, like the iPhone's (F3: Android left
  // the keyboard over Settings until Back).
  const closeSheet = useCallback(() => {
    Keyboard.dismiss();
    bottomSheetModalRef.current?.close();
  }, []);

  const { t } = useTranslation();

  const authorizeQuickConnect = useCallback(async () => {
    if (!quickConnectCode || !api) return;
    const ok = await authorizeQuickConnectCode(api, user?.Id, quickConnectCode);
    if (ok) {
      successHapticFeedback();
      Alert.alert(
        t("home.settings.quick_connect.success"),
        t("home.settings.quick_connect.quick_connect_authorized"),
      );
      setQuickConnectCode("");
      bottomSheetModalRef?.current?.close();
    } else {
      errorHapticFeedback();
      Alert.alert(
        t("home.settings.quick_connect.error"),
        t("home.settings.quick_connect.invalid_code"),
      );
    }
  }, [
    api,
    user?.Id,
    quickConnectCode,
    successHapticFeedback,
    errorHapticFeedback,
    t,
  ]);

  const openScanner = useCallback(() => {
    // The sheet would sit on top of the camera otherwise.
    markNavStart("quick-connect-scan", "page");
    bottomSheetModalRef.current?.dismiss();
    router.push("/(auth)/(tabs)/(home)/quick-connect-scan");
  }, [router]);

  const pasteCode = useCallback(async () => {
    // Builds without the expo-clipboard native module: probe first (no-op).
    if (!requireOptionalNativeModule("ExpoClipboard")) return;
    const Clipboard = await import("expo-clipboard");
    const text = await Clipboard.getStringAsync();
    const digits = (text || "").replace(/\D/g, "").slice(0, CODE_LENGTH);
    if (digits) setQuickConnectCode(digits);
  }, []);

  const eyebrow = `${t("home.settings.quick_connect.quick_connect_title")} · ${t(
    "pairing.pair_with_phone_title",
  )}`;

  return (
    <BottomSheetModal
      ref={bottomSheetModalRef}
      snapPoints={snapPoints}
      {...neonMenuSheetModalProps}
      keyboardBehavior={isAndroid ? "fillParent" : "interactive"}
      keyboardBlurBehavior='restore'
      android_keyboardInputMode='adjustResize'
      topInset={topInset}
      onDismiss={Keyboard.dismiss}
    >
      {mode === "scan" ? (
        <NeonSheet
          fill
          outlined
          eyebrow={eyebrow}
          title={t("home.settings.quick_connect.scan_the_qr_code")}
          accent={accent}
          onClose={closeSheet}
          primary={
            <Button
              onPress={openScanner}
              accent={accent}
              pulse
              iconLeft={
                <Feather name='camera' size={18} color={NeonBoard.onAccent} />
              }
            >
              {t("home.settings.quick_connect.scan_qr")}
            </Button>
          }
        >
          <NeonSheetNote center style={{ paddingBottom: 8 }}>
            {t("home.settings.quick_connect.scan_hint")}
          </NeonSheetNote>
          <Pressable
            onPress={() => setMode("code")}
            hitSlop={8}
            accessibilityRole='button'
            style={{
              alignSelf: "center",
              marginTop: 8,
              paddingHorizontal: Sizes.gutter,
            }}
          >
            <Text variant='tally' accent={accent}>
              {t("home.settings.quick_connect.type_code_instead")}
            </Text>
          </Pressable>
        </NeonSheet>
      ) : (
        <NeonSheet
          fill
          outlined
          eyebrow={eyebrow}
          title={t("home.settings.quick_connect.enter_the_code")}
          accent={accent}
          onBack={() => setMode("scan")}
          onClose={closeSheet}
          primary={
            <Button
              onPress={authorizeQuickConnect}
              accent={accent}
              pulse
              disabled={(quickConnectCode?.length ?? 0) < CODE_LENGTH}
              iconLeft={
                <Feather
                  name='check-circle'
                  size={18}
                  color={
                    (quickConnectCode?.length ?? 0) < CODE_LENGTH
                      ? NeonBoard.low
                      : NeonBoard.onAccent
                  }
                />
              }
            >
              {t("home.settings.quick_connect.authorize")}
            </Button>
          }
        >
          <NeonSheetNote center style={{ paddingBottom: 18 }}>
            {t("home.settings.quick_connect.enter_the_quick_connect_code")}
          </NeonSheetNote>
          <CodeCells
            value={quickConnectCode || ""}
            onChangeText={setQuickConnectCode}
            accent={accent}
          />
          <View
            style={{
              flexDirection: "row",
              justifyContent: "center",
              // The two links measure about 412 wide: one line on a 440-wide
              // screen like the iPhone (centred, so the narrower padding moves
              // nothing there), and they wrap rather than run off both edges
              // on a narrower phone (F2).
              flexWrap: "wrap",
              columnGap: 24,
              rowGap: 10,
              marginTop: 16,
              paddingHorizontal: 8,
            }}
          >
            <Pressable
              onPress={pasteCode}
              hitSlop={8}
              accessibilityRole='button'
            >
              <Text variant='tally' accent={accent}>
                {t("home.settings.quick_connect.paste_code")}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setMode("scan")}
              hitSlop={8}
              accessibilityRole='button'
            >
              <Text variant='tally' muted>
                {t("home.settings.quick_connect.scan_instead")}
              </Text>
            </Pressable>
          </View>
        </NeonSheet>
      )}
    </BottomSheetModal>
  );
};

interface Props extends ViewProps {
  accent?: string;
}

export const QuickConnect: React.FC<Props> = ({
  accent: accentProp,
  ...props
}) => {
  const accent = useAccent(accentProp);
  const isTv = Platform.isTV;
  const { t } = useTranslation();
  const [codeEntryRequested, setCodeEntryRequested] = useAtom(
    quickConnectCodeEntryRequestAtom,
  );
  const [mounted, setMounted] = useState(false);
  const [openRequest, setOpenRequest] = useState<SheetOpenRequest | null>(null);

  // The scan screen's "type the code instead" pops back here; reopen on the
  // code step once the pop transition completes.
  useEffect(() => {
    if (!codeEntryRequested) return;
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      if (cancelled) return;
      setCodeEntryRequested(false);
      setMounted(true);
      setOpenRequest((prev) => ({ id: (prev?.id ?? 0) + 1, mode: "code" }));
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [codeEntryRequested, setCodeEntryRequested]);

  const openScanSheet = useCallback(() => {
    // Reset to the scan step with an empty code when opening the sheet
    prewarmIosCameraPermission();
    setMounted(true);
    setOpenRequest((prev) => ({ id: (prev?.id ?? 0) + 1, mode: "scan" }));
  }, []);

  if (isTv) return null;

  return (
    <View {...props}>
      {/* The WeaselTV app's big yellow action in its own panel, with the
          grey hint under it inside the panel (owner mockup, 2026-12-03). */}
      <SettingsSectionLabel
        title={t("home.settings.quick_connect.quick_connect_title")}
      />
      <SettingsCard style={{ padding: 14 }}>
        <SettingsPrimaryButton
          onPress={openScanSheet}
          icon='qr-code-outline'
          label={t("pairing.pair_with_phone_title")}
        />
        <Text
          variant='meta'
          muted
          style={{ paddingTop: 12, paddingHorizontal: 4 }}
        >
          {t("home.settings.quick_connect.log_in_on_tv_hint")}
        </Text>
      </SettingsCard>

      {mounted && openRequest !== null && (
        <QuickConnectSheet accent={accent} openRequest={openRequest} />
      )}
    </View>
  );
};
