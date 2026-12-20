import { Stack } from "expo-router";
import { type ComponentProps, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { NeonHeader } from "@/components/common/NeonHeader";
import {
  neonRootScreenOptions,
  nestedTabPageScreenOptions,
  settingsScreenOptions,
  stackScreenListeners,
  stackScreenOptions,
} from "@/components/stacks/NestedTabPageStack";
import { ItemNavigationProvider } from "@/providers/ItemNavigationProvider";

type StackScreenOptions = ComponentProps<typeof Stack.Screen>["options"];

const SETTINGS_ROOT_OPTIONS = settingsScreenOptions(true);
const SETTINGS_SUBPAGE_OPTIONS = settingsScreenOptions();

const renderHomeHeader = () => <NeonHeader sessions profile />;
const renderBackOnlyHeader = ({
  navigation,
}: {
  navigation: { canGoBack: () => boolean; goBack: () => void };
}) => (
  <NeonHeader
    onBack={navigation.canGoBack() ? navigation.goBack : undefined}
    downloads={false}
  />
);

const SETTINGS_MARLIN_OPTIONS: StackScreenOptions = {
  ...SETTINGS_SUBPAGE_OPTIONS,
  title: "Marlin Search",
};
const SETTINGS_JELLYSEERR_OPTIONS: StackScreenOptions = {
  ...SETTINGS_SUBPAGE_OPTIONS,
  title: "Jellyseerr",
};
const SETTINGS_STREAMYSTATS_OPTIONS: StackScreenOptions = {
  ...SETTINGS_SUBPAGE_OPTIONS,
  title: "Streamystats",
};
const SETTINGS_KEFINTWEAKS_OPTIONS: StackScreenOptions = {
  ...SETTINGS_SUBPAGE_OPTIONS,
  title: "KefinTweaks",
};
const LIBRARY_OPTIONS: StackScreenOptions = {
  title: "",
  headerShown: !Platform.isTV,
  header: renderBackOnlyHeader,
};
const COLLECTIONS_OPTIONS: StackScreenOptions = {
  title: "",
  headerShown: !Platform.isTV,
  headerBlurEffect: "none",
  headerTransparent: false,
  headerShadowVisible: false,
};

// Keeps cold boot on the Home tab.
//
// Every tab group holds an `index` route, so all of them match the launch URL
// `/` equally well — a bare launch has no deep link, so Expo Router resolves
// `/`. It breaks that tie by first preferring a route that is its own group's
// anchor (`isInitial` in the getStateFromPath config sorter), and only then by
// group order, which is alphabetical because Metro sorts the `require.context`
// keys. When #1928 gave `(libraries)` and `(watchlists)` an `anchor` for their
// deep-entry back button, it also promoted them above the unanchored `(home)`,
// and `(libraries)` won that pair alphabetically — so the app booted into the
// library. Anchoring `(home)` puts it back in the running, ahead of
// `(libraries)`.
//
// So: do NOT add `anchor` to a tab group that sorts before `(home)` —
// `(custom-links)` or `(favorites)` — or the app boots into that tab instead.
// An `anchor` on the `(tabs)` layout itself does not help: it only seeds the
// tab underneath whichever tab the URL resolved to.
//
// The anchor is right on its own merits too: a deep link into a home sub-page
// (`/(auth)/(tabs)/(home)/settings`) now seeds the home list underneath, so
// the native stack renders a back button — the same reasoning as the comments
// in the `(libraries)` and `(watchlists)` layouts.
export const unstable_settings = { anchor: "index" };

export default function IndexLayout() {
  return (
    <ItemNavigationProvider origin='(home)'>
      <TabStack />
    </ItemNavigationProvider>
  );
}

function TabStack() {
  const { t } = useTranslation();

  const screenOptions = useMemo(
    () => ({
      index: {
        ...neonRootScreenOptions,
        title: t("tabs.home"),
        // Home is the only tab with the Sessions action: the Sessions page
        // lives in this stack, and one header polling is enough.
        header: renderHomeHeader,
      },
      downloads: {
        headerShown: !Platform.isTV,
        title: t("home.downloads.downloads_title"),
        header: renderBackOnlyHeader,
      },
      sessions: {
        title: t("home.sessions.title"),
        headerShown: !Platform.isTV,
        headerBlurEffect: "none" as const,
        headerTransparent: false,
        headerShadowVisible: false,
      },
      settings: {
        ...SETTINGS_ROOT_OPTIONS,
        title: t("home.settings.settings_title"),
      },
      companionLogin: {
        title: t("companion_login.title"),
        headerShown: !Platform.isTV,
        headerBlurEffect: "none" as const,
        headerTransparent: false,
        headerShadowVisible: false,
      },
      quickConnectScan: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.quick_connect.scan_qr"),
      },
      playbackControls: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.playback_controls.title"),
      },
      audioSubtitles: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.audio_subtitles.title"),
      },
      appearance: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.appearance.title"),
      },
      hideLibraries: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.other.hide_libraries"),
      },
      plugins: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.plugins.plugins_title"),
      },
      intro: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.intro.title"),
      },
      logs: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.logs.logs_title"),
      },
      network: {
        ...SETTINGS_SUBPAGE_OPTIONS,
        title: t("home.settings.network.title"),
      },
    }),
    [t],
  );

  return (
    <Stack
      screenOptions={stackScreenOptions}
      screenListeners={stackScreenListeners}
    >
      <Stack.Screen name='index' options={screenOptions.index} />
      <Stack.Screen name='downloads/index' options={screenOptions.downloads} />
      <Stack.Screen name='sessions/index' options={screenOptions.sessions} />
      <Stack.Screen name='settings' options={screenOptions.settings} />
      <Stack.Screen
        name='companion-login'
        options={screenOptions.companionLogin}
      />
      <Stack.Screen
        name='quick-connect-scan'
        options={screenOptions.quickConnectScan}
      />
      <Stack.Screen
        name='settings/playback-controls/page'
        options={screenOptions.playbackControls}
      />
      <Stack.Screen
        name='settings/audio-subtitles/page'
        options={screenOptions.audioSubtitles}
      />
      <Stack.Screen
        name='settings/appearance/page'
        options={screenOptions.appearance}
      />
      <Stack.Screen
        name='settings/appearance/hide-libraries/page'
        options={screenOptions.hideLibraries}
      />
      <Stack.Screen
        name='settings/hide-libraries/page'
        options={screenOptions.hideLibraries}
      />
      <Stack.Screen
        name='settings/plugins/page'
        options={screenOptions.plugins}
      />
      <Stack.Screen
        name='settings/plugins/marlin-search/page'
        options={SETTINGS_MARLIN_OPTIONS}
      />
      <Stack.Screen
        name='settings/plugins/jellyseerr/page'
        options={SETTINGS_JELLYSEERR_OPTIONS}
      />
      <Stack.Screen
        name='settings/plugins/streamystats/page'
        options={SETTINGS_STREAMYSTATS_OPTIONS}
      />
      <Stack.Screen
        name='settings/plugins/kefinTweaks/page'
        options={SETTINGS_KEFINTWEAKS_OPTIONS}
      />
      <Stack.Screen name='settings/intro/page' options={screenOptions.intro} />
      <Stack.Screen name='settings/logs/page' options={screenOptions.logs} />
      <Stack.Screen
        name='settings/network/page'
        options={screenOptions.network}
      />
      <Stack.Screen name='library/[libraryId]' options={LIBRARY_OPTIONS} />
      {Object.entries(nestedTabPageScreenOptions).map(([name, options]) => (
        <Stack.Screen key={name} name={name} options={options} />
      ))}
      <Stack.Screen
        name='collections/[collectionId]'
        options={COLLECTIONS_OPTIONS}
      />
    </Stack>
  );
}
