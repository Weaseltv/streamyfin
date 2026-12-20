import { Stack, Tabs, useSegments } from "expo-router";
import { useAtomValue } from "jotai";
import {
  type ComponentProps,
  type ComponentType,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
} from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { SystemBars } from "react-native-edge-to-edge";
import { NeonTabBar } from "@/components/common/NeonTabBar";
import { RequestUpdateBanner } from "@/components/jellyseerr/RequestUpdateBanner";
import type { TVNavBarProps, TVNavBarTab } from "@/components/tv/TVNavBar";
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

const TVNavBar: ComponentType<TVNavBarProps> | null = Platform.isTV
  ? (
      require("@/components/tv/TVNavBar") as {
        TVNavBar: ComponentType<TVNavBarProps>;
      }
    ).TVNavBar
  : null;

const renderTabBar: ComponentProps<typeof Tabs>["tabBar"] = (props) => (
  <NeonTabBar {...props} />
);

const TAB_SCREEN_OPTIONS: ComponentProps<typeof Tabs>["screenOptions"] = {
  headerShown: false,
  lazy: true,
  freezeOnBlur: true,
  sceneStyle: { backgroundColor: NeonBoard.stage },
};

const HOME_TAB_LISTENERS = {
  tabPress: () => {
    eventBus.emit("scrollToTop");
  },
};

const SEARCH_TAB_LISTENERS: ComponentProps<typeof Tabs.Screen>["listeners"] = ({
  navigation,
}) => ({
  tabPress: () => {
    if (!navigation.isFocused()) return;
    eventBus.emit("searchTabPressed");
  },
});

const REQUESTS_TAB_LISTENERS: ComponentProps<typeof Tabs.Screen>["listeners"] =
  ({ navigation }) => ({
    tabPress: () => {
      if (!navigation.isFocused()) return;
      navigation.navigate("(requests)", { screen: "index" });
      eventBus.emit("requestsTabPressed");
    },
  });

/**
 * Isolated TV-only leaf so phones never subscribe to `useSegments()` in
 * `TabLayout` on every push, pop, and tab switch.
 */
function TVHomeBackHandler() {
  useTVHomeBackHandler();
  return null;
}

/**
 * Isolated leaf for WeaselPlex Seerr auto-connect so `TabLayout` never
 * subscribes to full `useSettings()` or Seerr atoms.
 */
function WeaselSeerrAutoConnectController() {
  useWeaselSeerrAutoConnect();
  return null;
}

/**
 * Isolated leaf that redirects away from `(requests)` if it becomes hidden
 * (sign-out, kid profile) without forcing `TabLayout` to subscribe to
 * `useSegments()` on every adult navigation.
 */
function RequestsTabRedirectGuard() {
  const segments = useSegments();
  const requestsVisible = useAtomValue(requestsTabVisibleAtom);
  const router = useRouter();
  const onRequestsTab = (segments as string[]).includes("(requests)");

  useEffect(() => {
    if (!IS_ANDROID_TV && onRequestsTab && !requestsVisible) {
      router.replace("/(auth)/(tabs)/(home)");
    }
  }, [onRequestsTab, requestsVisible, router]);

  return null;
}

/**
 * Synchronous route guard for kid profiles: blocks rendering any adult-only
 * route synchronously on the very frame it would mount, while leaving adult
 * sessions completely free of `useSegments()` re-renders in `TabLayout`.
 */
function KidRouteBlocker({ children }: { children: ReactNode }) {
  const segments = useSegments();
  if (isAdultOnlyRoute(segments)) return null;
  return <>{children}</>;
}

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
      {TVNavBar ? (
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
      ) : null}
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
  const user = useAtomValue(userAtom);

  const homeOptions = useMemo(() => ({ title: t("tabs.home") }), [t]);
  const searchOptions = useMemo(() => ({ title: t("tabs.search") }), [t]);
  const favoritesOptions = useMemo(() => ({ title: t("tabs.favorites") }), [t]);
  const requestsOptions = useMemo(() => ({ title: t("tabs.requests") }), [t]);
  const librariesOptions = useMemo(() => ({ title: t("tabs.library") }), [t]);
  const watchlistsOptions = useMemo(
    () => ({ title: t("watchlists.title"), href: null as null }),
    [t],
  );
  const customLinksOptions = useMemo(
    () => ({ title: t("tabs.custom_links"), href: null as null }),
    [t],
  );
  const settingsOptions = useMemo(
    () => ({ title: t("tabs.settings"), href: null as null }),
    [t],
  );

  if (phoneProfilesEnabled && !user) {
    return (
      <>
        {Platform.isTV && <TVHomeBackHandler />}
        <WeaselSeerrAutoConnectController />
      </>
    );
  }

  if (IS_ANDROID_TV) {
    return (
      <>
        {Platform.isTV && <TVHomeBackHandler />}
        <WeaselSeerrAutoConnectController />
        <TVTabLayout />
      </>
    );
  }

  const tabsTree = (
    <View style={{ flex: 1, backgroundColor: NeonBoard.stage }}>
      <SystemBars hidden={false} style='light' />
      <RequestsTabRedirectGuard />
      {/* tvOS renders this branch too; request status is phones only. */}
      {!Platform.isTV && <RequestPolicyRunner />}
      {!Platform.isTV && <RequestStatusCoordinator />}
      {!Platform.isTV && <RequestLiveController />}
      {!Platform.isTV && <RequestPushController />}
      <Tabs tabBar={renderTabBar} screenOptions={TAB_SCREEN_OPTIONS}>
        <Tabs.Screen redirect name='index' />
        <Tabs.Screen
          listeners={HOME_TAB_LISTENERS}
          name='(home)'
          options={homeOptions}
        />
        <Tabs.Screen
          listeners={SEARCH_TAB_LISTENERS}
          name='(search)'
          options={searchOptions}
        />
        <Tabs.Screen name='(favorites)' options={favoritesOptions} />
        <Tabs.Screen
          // Pressing Requests while it is open returns to the queue, even from
          // a title page inside it, and clears the request search (plan 5.6).
          listeners={REQUESTS_TAB_LISTENERS}
          name='(requests)'
          options={requestsOptions}
        />
        <Tabs.Screen name='(libraries)' options={librariesOptions} />
        <Tabs.Screen name='(watchlists)' options={watchlistsOptions} />
        <Tabs.Screen name='(custom-links)' options={customLinksOptions} />
        <Tabs.Screen name='(settings)' options={settingsOptions} />
      </Tabs>
      {/* "Request sent" (and, from pull request 6, request updates) above the bar. */}
      {!Platform.isTV && <RequestUpdateBanner />}
    </View>
  );

  // Synchronous kid guard: never renders an adult-only route frame for kids.
  return (
    <>
      {Platform.isTV && <TVHomeBackHandler />}
      <WeaselSeerrAutoConnectController />
      {phoneProfilesEnabled && isPhoneKid(user) ? (
        <KidRouteBlocker>{tabsTree}</KidRouteBlocker>
      ) : (
        tabsTree
      )}
    </>
  );
}
