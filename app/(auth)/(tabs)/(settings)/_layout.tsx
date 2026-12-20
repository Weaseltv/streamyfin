import { Stack } from "expo-router";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import {
  stackScreenListeners,
  stackScreenOptions,
} from "@/components/stacks/NestedTabPageStack";

export default function SettingsLayout() {
  const { t } = useTranslation();
  return (
    <Stack
      screenOptions={stackScreenOptions}
      screenListeners={stackScreenListeners}
    >
      <Stack.Screen
        name='index'
        options={{
          headerShown: !Platform.isTV,
          headerTitle: t("tabs.settings"),
          headerBlurEffect: "none",
          headerTransparent: false,
          headerShadowVisible: false,
        }}
      />
    </Stack>
  );
}
