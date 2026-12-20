import type { Stack } from "expo-router";
import { type ComponentProps, memo, useEffect } from "react";
import { Platform } from "react-native";
import { useChristmas } from "@/components/common/Christmas";
import { NeonHeader } from "@/components/common/NeonHeader";
import { SettingsHeading } from "@/components/settings/SettingsLook";
import {
  PhoneStackHeader,
  type PhoneStackHeaderProps,
} from "@/components/stacks/PhoneStackHeader";
import { NeonBoard } from "@/constants/Colors";
import { FontFace } from "@/constants/neon";
import {
  pauseSnowfallForTransition,
  resumeSnowfallAfterTransition,
} from "@/utils/snowfallTransition";

type ICommonScreenOptions = ComponentProps<typeof Stack.Screen>["options"];

function renderPhoneStackHeader(props: PhoneStackHeaderProps) {
  return <PhoneStackHeader {...props} />;
}

const SettingsStackHeader = memo(function SettingsStackHeader({
  navigation,
  options,
  route,
  back,
  root,
}: PhoneStackHeaderProps & { root: boolean }) {
  const christmas = useChristmas();
  useEffect(() => {
    if (!christmas) return;
    const unsubStart = navigation.addListener("transitionStart", () => {
      pauseSnowfallForTransition();
    });
    const unsubEnd = navigation.addListener("transitionEnd", () => {
      resumeSnowfallAfterTransition();
    });
    return () => {
      unsubStart();
      unsubEnd();
    };
  }, [christmas, navigation]);

  const canGoBack = Boolean(back || navigation.canGoBack());

  return (
    <SettingsHeading
      title={typeof options.title === "string" ? options.title : route.name}
      backLabel={back?.title}
      onBack={canGoBack ? navigation.goBack : undefined}
      subpage={!root}
      routeKey={route.key}
      headerRight={options.headerRight}
      canGoBack={canGoBack}
    />
  );
});

function renderSettingsRootHeader(props: PhoneStackHeaderProps) {
  return <SettingsStackHeader {...props} root />;
}

function renderSettingsSubpageHeader(props: PhoneStackHeaderProps) {
  return <SettingsStackHeader {...props} root={false} />;
}

function renderNeonHeader() {
  return <NeonHeader />;
}

/**
 * Lightweight stack screen listeners so push/pop (including Back) transitions
 * pause December snowfall cleanly without JS frame contention.
 */
export const stackScreenListeners: ComponentProps<
  typeof Stack
>["screenListeners"] = {
  transitionStart: () => {
    pauseSnowfallForTransition();
  },
  transitionEnd: () => {
    resumeSnowfallAfterTransition();
  },
};

const headerTitleStyle = {
  ...FontFace.display,
  fontSize: 24,
  color: NeonBoard.text,
};

/**
 * Applied via `<Stack screenOptions={...}>` in every tab layout.
 *
 * The native stack renders its own back button, aligned by UIKit / the Android
 * Toolbar, so screens must never supply a custom `headerLeft` just to go back —
 * that is what knocked every header out of alignment. Headers sit on the flat
 * stage with a Condensed title; nothing is translucent or blurred.
 */
export const stackScreenOptions: ICommonScreenOptions = {
  freezeOnBlur: !Platform.isTV,
  // Android phones: a 0.15 s fade between pages (and on Back). The stock
  // Android change shows the new page after about 0.13 s and then keeps it
  // drifting sideways for another 0.45 s, which reads as a slow page. iPhone
  // keeps its native slide. Screens that set their own animation, the player
  // and the modals are unaffected.
  //
  // Android phones also draw the iPhone's header (centred title, round back
  // button, actions in a pill) instead of the native toolbar; see
  // PhoneStackHeader. Screens with their own `header` keep it.
  ...(Platform.OS === "android" && !Platform.isTV
    ? {
        animation: "fade" as const,
        header: renderPhoneStackHeader,
      }
    : {}),
  headerTintColor: NeonBoard.text,
  headerBackButtonDisplayMode: "minimal",
  headerStyle: { backgroundColor: NeonBoard.stage },
  headerTitleStyle,
  headerShadowVisible: false,
  contentStyle: { backgroundColor: NeonBoard.stage },
  scrollEdgeEffects: { top: "hidden" },
};

/**
 * The Settings pages opened from the Settings list: the title in the Settings
 * yellow, as on WeaselPlex TV (owner's "Option C", 2026-11-28). The iPhone's
 * native title can't draw the TV's glow, so these titles go without it on
 * both phones; the SETTINGS page head has it.
 */
export const settingsPageScreenOptions: ICommonScreenOptions = {
  headerTitleStyle: { ...headerTitleStyle, color: NeonBoard.settings },
};

const SETTINGS_ROOT_SCREEN_OPTIONS: ICommonScreenOptions = {
  headerShown: !Platform.isTV,
  headerTransparent: false,
  contentStyle: { backgroundColor: NeonBoard.settingsStage },
  header: renderSettingsRootHeader,
};

const SETTINGS_SUBPAGE_SCREEN_OPTIONS: ICommonScreenOptions = {
  headerShown: !Platform.isTV,
  headerTransparent: false,
  contentStyle: { backgroundColor: NeonBoard.settingsStage },
  header: renderSettingsSubpageHeader,
};

/**
 * Every phone Settings screen, as in the WeaselTV app (owner, 2026-12-03):
 * the SettingsHeading as the header, with a yellow back link that names the
 * page Back returns to ("< Home" on Settings, "< Settings" on its pages), and
 * the dark Settings stage under the page. `root` is the Settings page itself.
 */
export const settingsScreenOptions = (root = false): ICommonScreenOptions =>
  root ? SETTINGS_ROOT_SCREEN_OPTIONS : SETTINGS_SUBPAGE_SCREEN_OPTIONS;

/** Tab roots: the brand row instead of a native title. */
export const neonRootScreenOptions: ICommonScreenOptions = {
  headerShown: !Platform.isTV,
  header: renderNeonHeader,
};

export const commonScreenOptions: ICommonScreenOptions = {
  title: "",
  headerShown: !Platform.isTV,
  headerTransparent: true,
  headerShadowVisible: false,
  headerBlurEffect: "none",
  headerStyle: { backgroundColor: "transparent" },
};

const routes = ["persons/[personId]", "items/page", "series/[id]"];

export const nestedTabPageScreenOptions: Record<string, ICommonScreenOptions> =
  Object.fromEntries(routes.map((route) => [route, commonScreenOptions]));
