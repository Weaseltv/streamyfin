import { Stack, Tabs, useSegments } from "expo-router";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { SystemBars } from "react-native-edge-to-edge";
import { NeonTabBar } from "@/components/common/NeonTabBar";
import { HomeSnowfall } from "@/components/home/HomeSnowfall";
import { RequestUpdateBanner } from "@/components/jellyseerr/RequestUpdateBanner";
import type { TVNavBarTab } from "@/components/tv/TVNavBar";
import { TVNavBar } from "@/components/tv/TVNavBar";
import { NeonBoard } from "@/constants/Colors";
import useRouter from "@/hooks/useAppRouter";
import {
  isTabRoute,
  useTVHomeBackHandler,
  useTVTabRootBackHandler,
} from "@/hooks/useTVBackHandler";
import { useWeaselSeerrAutoConnect } from "@/hooks/useWeaselSeerrAutoConnect";
import { userAtom } from "@/providers/JellyfinProvider";
import { RequestLiveController } from "@/providers/RequestLiveController";
import { RequestPolicyRunner } from "@/providers/RequestPolicyRunner";
import { RequestPushController } from "@/providers/RequestPushController";
import { RequestStatusCoordinator } from "@/providers/RequestStatusCoordinator";
import { requestsTabVisibleAtom } from "@/utils/atoms/requestStatus";
import { useSettings } from "@/utils/atoms/settings";
import { eventBus } from "@/utils/eventBus";
import { isAdultOnlyRoute } from "@/utils/profiles/navigation";
import {
  isPhoneKid,
  phoneProfilesEnabled,
} from "@/utils/profiles/phoneProfiles";

const IS_ANDROID_TV = Platform.isTV && Platform.OS === "android";

function TVTabLayout() {
  const { settings } = useSettings();
  const { t } = useTranslation();
  const segments = useSegments();
  const router = useRouter();

  const currentTab = segments.find(isTabRoute);
  // The generated segment union varies with the route tree (TV vs mobile
  // typegen), so compare as a plain string.
  const lastSegment: string = segments[segments.length - 1] ?? "";
  const atTabRoot = isTabRoute(lastSegment) || lastSegment === "index";

  const tabs: TVNavBarTab[] = useMemo(
    () =>
      [
        { key: "(home)", label: t("tabs.home") },
        { key: "(search)", label: t("tabs.search") },
        { key: "(favorites)", label: t("tabs.favorites") },
        !settings?.streamyStatsServerUrl || settings?.hideWatchlistsTab
          ? null
          : { key: "(watchlists)", label: t("watchlists.title") },
        { key: "(libraries)", label: t("tabs.library") },
        !settings?.showCustomMenuLinks
          ? null
          : { key: "(custom-links)", label: t("tabs.custom_links") },
        { key: "(settings)", label: t("tabs.settings") },
      ].filter((tab): tab is TVNavBarTab => tab !== null),
    [
      settings?.streamyStatsServerUrl,
      settings?.hideWatchlistsTab,
      settings?.showCustomMenuLinks,
      t,
    ],
  );

  const activeTabKey = currentTab ?? "(home)";

  const visibleKeys = useMemo(
    () => new Set(tabs.map((tab) => tab.key)),
    [tabs],
  );

  const handleTabChange = useCallback(
    (key: string) => {
      if (key === currentTab) return;

      if (key === "(home)") eventBus.emit("scrollToTop");
      if (key === "(search)") eventBus.emit("searchTabPressed");

      router.replace(`/(auth)/(tabs)/${key}`);
    },
    [currentTab, router],
  );

  const navigateHome = useCallback(() => {
    router.replace("/(auth)/(tabs)/(home)");
  }, [router]);
  useTVTabRootBackHandler(navigateHome, atTabRoot, currentTab);

  // If current tab is no longer visible (setting changed), navigate to home
  useEffect(() => {
    if (!visibleKeys.has(activeTabKey) && activeTabKey !== "(home)") {
      router.replace("/(auth)/(tabs)/(home)");
    }
  }, [visibleKeys, activeTabKey, router]);

  return (
    <View style={{ flex: 1 }}>
      <SystemBars hidden={false} style='light' />
      <Stack
        screenOptions={{ headerShown: false, animation: "none" }}
        initialRouteName='(home)'
      >
        <Stack.Screen name='index' redirect />
      </Stack>
      <TVNavBar
        tabs={tabs}
        activeTabKey={activeTabKey}
        onTabChange={handleTabChange}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          zIndex: 1000,
        }}
      />
    </View>
  );
}

/**
 * Phone tabs: the custom Neon Board bar, Home · Search · Watchlist · Requests ·
 * Library (Requests only when `requestsTabVisibleAtom` says so: phones, not a
 * kid profile). Streamystats watchlists and custom links are never phone tabs,
 * and Settings opens from the gear in the brand row. TV keeps `TVNavBar`.
 */
export default function TabLayout() {
  const { t } = useTranslation();
  const router = useRouter();
  const segments = useSegments();
  const requestsVisible = useAtomValue(requestsTabVisibleAtom);
  const user = useAtomValue(userAtom);
  const onRequestsTab = (segments as string[]).includes("(requests)");

  // Must be called before any conditional return (rules of hooks)
  useTVHomeBackHandler();
  // WeaselPlex: silently connect the pinned Seerr server with the Jellyfin
  // session, so requesting works after one Quick Connect sign-in. Here, above
  // the TV/phone split, so every form factor provisions the same way.
  useWeaselSeerrAutoConnect();

  // The Requests tab stopped being shown while open (sign-out, a kid profile):
  // leave it, as TVTabLayout does for a hidden tab. Checked on every change,
  // not only when visibility changes; the stack's own guard covers nested pages.
  useEffect(() => {
    if (!IS_ANDROID_TV && onRequestsTab && !requestsVisible) {
      router.replace("/(auth)/(tabs)/(home)");
    }
  }, [onRequestsTab, requestsVisible, router]);

  if (
    phoneProfilesEnabled &&
    (!user || (isPhoneKid(user) && isAdultOnlyRoute(segments)))
  )
    return null;

  if (IS_ANDROID_TV) {
    return <TVTabLayout />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: NeonBoard.stage }}>
      <SystemBars hidden={false} style='light' />
      {/* tvOS renders this branch too; request status is phones only. */}
      {!Platform.isTV && <RequestPolicyRunner />}
      {!Platform.isTV && <RequestStatusCoordinator />}
      {!Platform.isTV && <RequestLiveController />}
      {!Platform.isTV && <RequestPushController />}
      <Tabs
        tabBar={(props) => <NeonTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          lazy: true,
          freezeOnBlur: true,
          sceneStyle: { backgroundColor: NeonBoard.stage },
        }}
      >
        <Tabs.Screen redirect name='index' />
        <Tabs.Screen
          listeners={{
            tabPress: () => {
              eventBus.emit("scrollToTop");
            },
          }}
          name='(home)'
          options={{ title: t("tabs.home") }}
        />
        <Tabs.Screen
          listeners={{
            tabPress: () => {
              eventBus.emit("searchTabPressed");
            },
          }}
          name='(search)'
          options={{ title: t("tabs.search") }}
        />
        <Tabs.Screen
          name='(favorites)'
          options={{ title: t("tabs.favorites") }}
        />
        <Tabs.Screen
          // Pressing Requests while it is open returns to the queue, even from
          // a title page inside it, and clears the request search (plan 5.6).
          listeners={({ navigation }) => ({
            tabPress: () => {
              if (!navigation.isFocused()) return;
              navigation.navigate("(requests)", { screen: "index" });
              eventBus.emit("requestsTabPressed");
            },
          })}
          name='(requests)'
          options={{ title: t("tabs.requests") }}
        />
        <Tabs.Screen
          name='(libraries)'
          options={{ title: t("tabs.library") }}
        />
        <Tabs.Screen
          name='(watchlists)'
          options={{ title: t("watchlists.title"), href: null }}
        />
        <Tabs.Screen
          name='(custom-links)'
          options={{ title: t("tabs.custom_links"), href: null }}
        />
        <Tabs.Screen
          name='(settings)'
          options={{ title: t("tabs.settings"), href: null }}
        />
      </Tabs>
      {Platform.OS === "ios" && !Platform.isTV && <HomeSnowfall />}
      {/* "Request sent" (and, from pull request 6, request updates) above the bar. */}
      {!Platform.isTV && <RequestUpdateBanner />}
    </View>
  );
}
