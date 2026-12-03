import { Stack } from "expo-router";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { NeonHeader } from "@/components/common/NeonHeader";
import {
  neonRootScreenOptions,
  nestedTabPageScreenOptions,
  settingsScreenOptions,
  stackScreenOptions,
} from "@/components/stacks/NestedTabPageStack";
import { ItemNavigationProvider } from "@/providers/ItemNavigationProvider";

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

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Screen
        name='index'
        options={{
          ...neonRootScreenOptions,
          title: t("tabs.home"),
          // Home is the only tab with the Sessions action: the Sessions page
          // lives in this stack, and one header polling is enough.
          header: () => <NeonHeader sessions profile />,
        }}
      />
      <Stack.Screen
        name='downloads/index'
        options={{
          headerShown: !Platform.isTV,
          title: t("home.downloads.downloads_title"),
          header: ({ navigation }) => (
            <NeonHeader
              onBack={navigation.canGoBack() ? navigation.goBack : undefined}
              downloads={false}
            />
          ),
        }}
      />
      <Stack.Screen
        name='sessions/index'
        options={{
          title: t("home.sessions.title"),
          headerShown: !Platform.isTV,
          headerBlurEffect: "none",
          headerTransparent: false,
          headerShadowVisible: false,
        }}
      />
      <Stack.Screen
        name='settings'
        options={{
          ...settingsScreenOptions(true),
          title: t("home.settings.settings_title"),
        }}
      />
      <Stack.Screen
        name='companion-login'
        options={{
          title: t("companion_login.title"),
          headerShown: !Platform.isTV,
          headerBlurEffect: "none",
          headerTransparent: false,
          headerShadowVisible: false,
        }}
      />
      <Stack.Screen
        name='quick-connect-scan'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.quick_connect.scan_qr"),
        }}
      />
      <Stack.Screen
        name='settings/playback-controls/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.playback_controls.title"),
        }}
      />
      <Stack.Screen
        name='settings/audio-subtitles/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.audio_subtitles.title"),
        }}
      />
      <Stack.Screen
        name='settings/appearance/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.appearance.title"),
        }}
      />
      <Stack.Screen
        name='settings/appearance/hide-libraries/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.other.hide_libraries"),
        }}
      />
      <Stack.Screen
        name='settings/hide-libraries/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.other.hide_libraries"),
        }}
      />
      <Stack.Screen
        name='settings/plugins/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.plugins.plugins_title"),
        }}
      />
      <Stack.Screen
        name='settings/plugins/marlin-search/page'
        options={{
          ...settingsScreenOptions(),
          title: "Marlin Search",
        }}
      />
      <Stack.Screen
        name='settings/plugins/jellyseerr/page'
        options={{
          ...settingsScreenOptions(),
          title: "Jellyseerr",
        }}
      />
      <Stack.Screen
        name='settings/plugins/streamystats/page'
        options={{
          ...settingsScreenOptions(),
          title: "Streamystats",
        }}
      />
      <Stack.Screen
        name='settings/plugins/kefinTweaks/page'
        options={{
          ...settingsScreenOptions(),
          title: "KefinTweaks",
        }}
      />
      <Stack.Screen
        name='settings/intro/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.intro.title"),
        }}
      />
      <Stack.Screen
        name='settings/logs/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.logs.logs_title"),
        }}
      />
      <Stack.Screen
        name='settings/network/page'
        options={{
          ...settingsScreenOptions(),
          title: t("home.settings.network.title"),
        }}
      />
      <Stack.Screen
        name='library/[libraryId]'
        options={{
          title: "",
          headerShown: !Platform.isTV,
          header: ({ navigation }) => (
            <NeonHeader
              onBack={navigation.canGoBack() ? navigation.goBack : undefined}
              downloads={false}
            />
          ),
        }}
      />
      {Object.entries(nestedTabPageScreenOptions).map(([name, options]) => (
        <Stack.Screen key={name} name={name} options={options} />
      ))}
      <Stack.Screen
        name='collections/[collectionId]'
        options={{
          title: "",
          headerShown: !Platform.isTV,
          headerBlurEffect: "none",
          headerTransparent: false,
          headerShadowVisible: false,
        }}
      />
    </Stack>
  );
}
