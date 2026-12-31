import { ChristmasCalendar } from "@/components/common/Christmas";
import { ChristmasSnowfall } from "@/components/common/ChristmasSnowfall";
import { ItemActionSheetHost } from "@/components/common/ItemActionSheetHost";
import { MenuPopoverHost } from "@/components/common/MenuPopover";
import {
  startupReadySessionAtom,
  startupSessionKey,
} from "@/utils/atoms/startupReady";
import { startSessionRegistration } from "@/utils/startup/registration";
import "@/augmentations";
import { ActionSheetProvider } from "@expo/react-native-action-sheet";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import NetInfo from "@react-native-community/netinfo";
import {
  hydrate,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import * as BackgroundTask from "expo-background-task";
import Constants from "expo-constants";
import * as Device from "expo-device";
import { Image } from "expo-image";
import { DarkTheme, ThemeProvider } from "expo-router/react-navigation";
import { AppState, InteractionManager, Platform } from "react-native";
import { AppUpdatePrompt } from "@/components/AppUpdatePrompt";
import { ConfirmDeleteHost } from "@/components/common/ConfirmDeleteHost";
import { GlobalModal } from "@/components/GlobalModal";
import { PendingAccountSaveModal } from "@/components/PendingAccountSaveModal";
import { SeasonalAppIcon } from "@/components/SeasonalAppIcon";
import { Freshness } from "@/constants/queryFreshness";
import { useOpenRequestRow } from "@/hooks/useRequestStatus";
import { enableTVMenuKeyInterception } from "@/hooks/useTVBackHandler";
import i18n from "@/i18n";
import { DownloadProvider } from "@/providers/DownloadProvider";
import { GlobalModalProvider } from "@/providers/GlobalModalProvider";
import { InactivityProvider } from "@/providers/InactivityProvider";
import { IntroSheetProvider } from "@/providers/IntroSheetProvider";
import { apiAtom, JellyfinProvider } from "@/providers/JellyfinProvider";
import { NativePlayerProvider } from "@/providers/NativePlayerProvider";
import { NetworkStatusProvider } from "@/providers/NetworkStatusProvider";
import { PlaySettingsProvider } from "@/providers/PlaySettingsProvider";
import { ServerUrlProvider } from "@/providers/ServerUrlProvider";
import { WebSocketProvider } from "@/providers/WebSocketProvider";
import { WifiSsidProvider } from "@/providers/WifiSsidProvider";
import {
  expoPushTokenAtom,
  notificationPermissionAtom,
} from "@/utils/atoms/requestPush";
import { useSetting } from "@/utils/atoms/settings";
import {
  BACKGROUND_FETCH_TASK,
  BACKGROUND_FETCH_TASK_SESSIONS,
  registerBackgroundFetchAsyncSessions,
} from "@/utils/background-tasks";
import { getOrSetDeviceId } from "@/utils/device";
import {
  LogProvider,
  writeErrorLog,
  writeInfoLog,
  writeToLog,
} from "@/utils/log";
import { storage } from "@/utils/mmkv";
import { markNavStartAt } from "@/utils/navTiming";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import {
  createOfflinePersister,
  offlineCacheScope,
  registerOfflinePersister,
} from "@/utils/query/offlinePersistence";
import { playbackRefreshQueue } from "@/utils/query/playbackRefresh";
import {
  handleRequestNotificationTap,
  onRequestNotificationReceived,
} from "@/utils/requestStatus/native/pushHandling";
import { isRequestKind } from "@/utils/requestStatus/pushPayload";
import {
  isPlayerRouteAtom,
  resumeSnowfallAfterTransition,
} from "@/utils/snowfallTransition";

const Notifications = !Platform.isTV ? require("expo-notifications") : null;

import { getSessionApi } from "@jellyfin/sdk/lib/utils/api/session-api";
import { getLocales } from "expo-localization";
import type { EventSubscription } from "expo-modules-core";
import type {
  Notification,
  NotificationResponse,
} from "expo-notifications/build/Notifications.types";
import type { ExpoPushToken } from "expo-notifications/build/Tokens.types";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import * as TaskManager from "expo-task-manager";
import { Provider as JotaiProvider, useAtom, useAtomValue } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { I18nextProvider } from "react-i18next";
import { Appearance, LogBox } from "react-native";
import { SystemBars } from "react-native-edge-to-edge";
import { GestureHandlerRootView } from "react-native-gesture-handler";

// Suppress harmless tvOS warning from react-native-gesture-handler
if (Platform.isTV) {
  LogBox.ignoreLogs(["HoverGestureHandler is not supported on tvOS"]);
}

import useRouter from "@/hooks/useAppRouter";
import { userAtom } from "@/providers/JellyfinProvider";
import { store as jotaiStore, store } from "@/utils/store";
import "react-native-reanimated";
import {
  configureReanimatedLogger,
  ReanimatedLogLevel,
} from "react-native-reanimated";
import { Toaster } from "sonner-native";

// Disable strict mode warnings for reading shared values during render
configureReanimatedLogger({
  level: ReanimatedLogLevel.warn,
  strict: false,
});

if (!Platform.isTV) {
  Notifications.setNotificationHandler({
    // A request notification never shows while the app is open (plan 5.10 step 3): the in-app
    // card announces it at a safe moment instead. Everything else behaves as before.
    handleNotification: async (notification: Notification) =>
      isRequestKind(notification.request.content.data)
        ? {
            shouldShowBanner: false,
            shouldShowList: false,
            shouldPlaySound: false,
            shouldSetBadge: false,
          }
        : {
            shouldShowBanner: true,
            shouldShowList: true,
            shouldPlaySound: true,
            shouldSetBadge: false,
          },
  });
}

const APP_START_MS = performance.now();

// Keep the splash screen visible while we fetch resources
SplashScreen.preventAutoHideAsync();
markNavStartAt("home-cold", "cold", APP_START_MS);

// Set the animation options. This is optional.
SplashScreen.setOptions({
  duration: 150,
  fade: true,
});

// Cap expo-image's in-memory cache. Default is unbounded (maxMemoryCost=0),
// which on a 2GB Android TV box leads to ~200MB of decoded backdrops/posters
// pinned in RAM after browsing. Caps are intentionally tighter on TV (which
// has less RAM and runs alongside libmpv/MediaCodec) than on mobile.
// Cost is measured in bytes of decoded bitmap (ARGB8888 = 4 bytes/pixel).
try {
  Image.configureCache({
    maxMemoryCost: Platform.isTV
      ? 8 * 1024 * 1024 // ~8 MB on TV
      : 128 * 1024 * 1024, // ~128 MB on mobile
    maxDiskSize: 200 * 1024 * 1024, // 200 MB disk cache on all platforms
  });
} catch {
  // configureCache is a no-op on some platforms/versions; safe to ignore.
}

function useNotificationObserver() {
  const router = useRouter();
  const openRequestRow = useOpenRequestRow();

  useEffect(() => {
    if (Platform.isTV) return;

    let isMounted = true;

    Notifications.getLastNotificationResponseAsync().then(
      (response: { notification: any }) => {
        if (!isMounted || !response?.notification) {
          return;
        }
        const data = response.notification.request.content.data;
        // Request notifications never take the generic route (plan 5.10 step 4).
        if (isRequestKind(data)) {
          void handleRequestNotificationTap(
            response.notification.request.identifier,
            data,
            openRequestRow,
          );
          return;
        }
        const url = data?.url;
        if (url) {
          router.push(url);
        }
      },
    );

    return () => {
      isMounted = false;
    };
  }, [router, openRequestRow]);
}

if (!Platform.isTV) {
  TaskManager.defineTask(BACKGROUND_FETCH_TASK_SESSIONS, async () => {
    console.log("TaskManager ~ sessions trigger");

    const api = store.get(apiAtom);
    if (api === null || api === undefined) return;

    const response = await getSessionApi(api).getSessions({
      activeWithinSeconds: 360,
    });

    const result = response.data.filter((s) => s.NowPlayingItem);
    Notifications.setBadgeCountAsync(result.length);

    return BackgroundTask.BackgroundTaskResult.Success;
  });

  TaskManager.defineTask(BACKGROUND_FETCH_TASK, async () => {
    console.log("TaskManager ~ trigger");
    // Background fetch task placeholder - currently unused
    return BackgroundTask.BackgroundTaskResult.Success;
  });
}

const checkAndRequestPermissions = async () => {
  try {
    const hasAskedBefore = storage.getString(
      "hasAskedForNotificationPermission",
    );
    let granted = false;
    if (hasAskedBefore !== "true") {
      const { status } = await Notifications.requestPermissionsAsync();
      granted = status === "granted";
      if (granted) {
        writeToLog("INFO", "Notification permissions granted.");
      } else {
        writeToLog("ERROR", "Notification permissions denied.");
      }
      storage.set("hasAskedForNotificationPermission", "true");
    } else {
      // Already asked before, check current status
      const { status } = await Notifications.getPermissionsAsync();
      granted = status === "granted";
      if (!granted) {
        writeToLog(
          "ERROR",
          "Notification permissions denied (already asked before).",
        );
      }
    }
    return granted;
  } catch (error) {
    writeToLog(
      "ERROR",
      "Error checking/requesting notification permissions:",
      error,
    );
    console.error("Error checking/requesting notification permissions:", error);
    return false;
  }
};

export default function RootLayout() {
  useEffect(() => {
    Appearance.setColorScheme("dark");
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <JotaiProvider store={jotaiStore}>
        <ActionSheetProvider>
          <I18nextProvider i18n={i18n}>
            <ChristmasCalendar>
              <Layout />
            </ChristmasCalendar>
          </I18nextProvider>
        </ActionSheetProvider>
      </JotaiProvider>
    </GestureHandlerRootView>
  );
}

// Set up online manager for network-aware query behavior
onlineManager.setEventListener((setOnline) => {
  // Seed the state immediately. NetInfo.addEventListener only fires on CHANGE,
  // so on a session where the network never transitions setOnline is never
  // called and onlineManager keeps its default. That matters because
  // invalidateQueriesWhenOnline silently resolves when isOnline() is false:
  // a pull-to-refresh completes its spinner and refetches nothing, with no
  // error anywhere. Observed on iOS 2026-09-02 — force-quitting the app fixed
  // the stale rows (refetchOnMount is ungated) while pull-to-refresh did not.
  NetInfo.fetch()
    .then((state) => setOnline(!!state.isConnected))
    .catch(() => setOnline(true)); // unknown beats falsely-offline

  return NetInfo.addEventListener((state) => {
    setOnline(!!state.isConnected);
  });
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Freshness.default, // Tiered freshness; WebSocket + PlaybackRefreshQueue push invalidations
      gcTime: 1000 * 60 * 60 * 24, // 24 hours - keep in cache for offline
      networkMode: "offlineFirst", // Return cache first, refetch if online
      refetchOnMount: true, // Refetch when stale on mount
      refetchOnReconnect: true, // Refetch when network reconnects
      refetchOnWindowFocus: false, // Not needed for mobile
      retry: (failureCount) => {
        if (!onlineManager.isOnline()) return false;
        return failureCount < 3;
      },
    },
    mutations: {
      networkMode: "online", // Only run mutations when online
    },
  },
});

// Query snapshots are separate from the authoritative downloads store.
// Scoped per authenticated user (and kid ceiling) with lazy dirty-flag
// dehydration inside InteractionManager.runAfterInteractions when idle.
const mmkvPersister = createOfflinePersister(
  {
    getItem: (key) => storage.getString(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.remove(key),
  },
  {
    gate: playbackRefreshQueue(queryClient),
    // Phones save Home's rows ahead of visited titles; TV keeps its order.
    order: Platform.isTV ? "visitedFirst" : "homeFirst",
    queryClient,
    scoped: true,
    scheduleIdle: (callback) => {
      let idleHandle: number | undefined;
      let cancelled = false;
      const interaction = InteractionManager.runAfterInteractions(() => {
        if (cancelled) return;
        if (typeof requestIdleCallback === "function") {
          idleHandle = requestIdleCallback(
            () => {
              idleHandle = undefined;
              if (!cancelled) callback();
            },
            { timeout: 5000 },
          );
        } else {
          callback();
        }
      });
      return () => {
        cancelled = true;
        interaction.cancel();
        if (
          idleHandle !== undefined &&
          typeof cancelIdleCallback === "function"
        ) {
          cancelIdleCallback(idleHandle);
        }
      };
    },
  },
);

registerOfflinePersister(mmkvPersister);

// Synchronously hydrate only the authenticated user's compact `:boot` tier
// (Home rows, kidHome, userViews, library-count, recentlyAddedNewCount) before
// Frame 1 so Home paints immediately without parsing ~1 MB of detail/library
// snapshots. The `:warm` tier hydrates asynchronously after first paint inside
// RootSessionEffects. Multi-profile, kid, and PIN-protected phones start with
// null api/user atoms so nothing is hydrated here until `publishPhoneProfile`
// finishes live checks.
{
  const bootApi = store.get(apiAtom);
  const bootUser = store.get(userAtom);
  if (bootApi?.basePath && bootUser?.Id && !isPhoneKid(bootUser)) {
    const scope = offlineCacheScope(bootApi.basePath, bootUser.Id);
    if (scope) {
      mmkvPersister.setActiveScope(scope);
      const restored = mmkvPersister.restoreBootClientForScope(scope);
      if (restored?.clientState) {
        hydrate(queryClient, restored.clientState);
      }
    }
  }
}

mmkvPersister.subscribeQueryClient(queryClient);

const ROOT_SCREEN_LISTENERS = ({
  navigation,
}: {
  navigation: { getState: () => { routes: { name: string }[] } };
}) => ({
  state: () => {
    const hasPlayer = navigation
      .getState()
      .routes.some((route) => route.name === "(auth)/player");
    if (store.get(isPlayerRouteAtom) !== hasPlayer) {
      store.set(isPlayerRouteAtom, hasPlayer);
    }
  },
  transitionEnd: () => {
    resumeSnowfallAfterTransition();
    const hasPlayer = navigation
      .getState()
      .routes.some((route) => route.name === "(auth)/player");
    if (store.get(isPlayerRouteAtom) !== hasPlayer) {
      store.set(isPlayerRouteAtom, hasPlayer);
    }
    // Also covers a route replacement/logout: release only
    // after a real native transition and when no player remains.
    if (!hasPlayer) {
      playbackRefreshQueue(queryClient).close();
    }
  },
});

const TOAST_OPTIONS = {
  style: {
    backgroundColor: "#262626",
    borderColor: "#363639",
    borderWidth: 1,
  },
  titleStyle: {
    color: "white",
  },
};

const TABS_SCREEN_OPTIONS = {
  freezeOnBlur: !Platform.isTV,
  headerShown: false,
  title: "",
  header: () => null,
};

const PLAYER_SCREEN_OPTIONS = {
  headerShown: false,
  title: "",
  header: () => null,
};

const LOGIN_SCREEN_OPTIONS = {
  headerShown: Platform.isTV,
  title: "",
  headerTransparent: Platform.OS === "ios",
};

const TV_MODAL_OPTIONS = {
  headerShown: false,
  presentation: "transparentModal" as const,
  animation: "fade" as const,
};

const NOTIFICATION_CHANNELS_VERSION_KEY = "notificationChannelsVersion";
const NOTIFICATION_CHANNELS_VERSION = "1";
const NOTIFICATION_CHANNELS_FALLBACK_MS = 4_000;
const WARM_CACHE_HYDRATE_DELAY_MS = 150;
const WARM_CACHE_STARTUP_FALLBACK_MS = 1_500;

function KeyedItemActionSheetHost() {
  const user = useAtomValue(userAtom);
  return <ItemActionSheetHost key={user?.Id ?? "signed-out"} />;
}

/**
 * Leaf for volatile root session subscriptions (language, notifications,
 * AppState background flush, TV menu key) so `Layout` never re-renders after
 * mount.
 */
function RootSessionEffects() {
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") mmkvPersister.flush();
    });
    return () => subscription.remove();
  }, []);
  const preferedLanguage = useSetting("preferedLanguage");
  const [user] = useAtom(userAtom);
  const [api] = useAtom(apiAtom);
  const router = useRouter();

  // Enable TV menu key interception so React Native handles it instead of tvOS
  useEffect(() => {
    enableTVMenuKeyInterception();
  }, []);

  useEffect(() => {
    const language = preferedLanguage ?? getLocales()[0].languageCode ?? "en";
    if (i18n.language !== language) void i18n.changeLanguage(language);
  }, [preferedLanguage]);

  useNotificationObserver();

  const sessionKey = startupSessionKey(api?.basePath, user?.Id);
  const startupReady = useAtomValue(startupReadySessionAtom);
  const sessionRef = useRef(sessionKey);
  sessionRef.current = sessionKey;
  const registrationAttempts = useRef(new Set<string>());
  const postedTokens = useRef(new Set<string>());
  const [expoPushToken, setExpoPushToken] = useState<{
    token: ExpoPushToken;
    sessionKey: string;
  }>();
  const openRequestRow = useOpenRequestRow();
  const openRequestRowRef = useRef(openRequestRow);
  openRequestRowRef.current = openRequestRow;
  const notificationListener = useRef<EventSubscription>(null);
  const responseListener = useRef<EventSubscription>(null);

  useEffect(() => {
    if (
      !Platform.isTV &&
      expoPushToken &&
      api &&
      user?.Id &&
      sessionKey &&
      expoPushToken.sessionKey === sessionKey
    ) {
      const postKey = JSON.stringify([sessionKey, expoPushToken.token.data]);
      if (postedTokens.current.has(postKey)) return;
      postedTokens.current.add(postKey);
      api
        ?.post("/Streamyfin/device", {
          token: expoPushToken.token.data,
          deviceId: getOrSetDeviceId(),
          userId: user.Id,
        })
        .catch(() => {
          postedTokens.current.delete(postKey);
          writeErrorLog("Failed to push expo push token to plugin");
        });
    }
  }, [api, expoPushToken, sessionKey, user?.Id]);

  // Hydrate the `:warm` offline cache tier asynchronously after Home paints so
  // large visited detail/library snapshots never block Frame 1.
  useEffect(() => {
    const scope = mmkvPersister.getActiveScope();
    if (!scope) return;

    let cancelled = false;
    let delayTimer: ReturnType<typeof setTimeout> | undefined;
    let interaction:
      | ReturnType<typeof InteractionManager.runAfterInteractions>
      | undefined;

    const scheduleWarmHydration = () => {
      if (cancelled) return;
      interaction = InteractionManager.runAfterInteractions(() => {
        if (cancelled) return;
        delayTimer = setTimeout(() => {
          if (!cancelled) {
            mmkvPersister.ensureWarmCacheHydrated(queryClient, scope);
          }
        }, WARM_CACHE_HYDRATE_DELAY_MS);
      });
    };

    if (Platform.isTV || (sessionKey && startupReady === sessionKey)) {
      scheduleWarmHydration();
      return () => {
        cancelled = true;
        interaction?.cancel();
        if (delayTimer !== undefined) clearTimeout(delayTimer);
      };
    }

    const fallbackTimer = setTimeout(
      scheduleWarmHydration,
      WARM_CACHE_STARTUP_FALLBACK_MS,
    );
    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
      interaction?.cancel();
      if (delayTimer !== undefined) clearTimeout(delayTimer);
    };
  }, [
    api?.basePath,
    user?.Id,
    user?.Policy?.MaxParentalRating,
    sessionKey,
    startupReady,
  ]);

  useEffect(() => {
    if (Platform.OS !== "android" || Platform.isTV) return;
    if (
      storage.getString(NOTIFICATION_CHANNELS_VERSION_KEY) ===
      NOTIFICATION_CHANNELS_VERSION
    ) {
      return;
    }

    let cancelled = false;
    const createChannels = async () => {
      if (cancelled) return;
      await Promise.all([
        Notifications?.setNotificationChannelAsync("default", {
          name: "default",
        }),
        // Request updates (ready, couldn't be added): high importance so they show a banner; the
        // website sends this channel id (plan 5.10 step 7).
        Notifications?.setNotificationChannelAsync("request-updates", {
          name: "Request updates",
          importance: Notifications.AndroidImportance.HIGH,
        }),
        // Create dedicated channel for download notifications
        Notifications?.setNotificationChannelAsync("downloads", {
          name: "Downloads",
          importance: Notifications.AndroidImportance.DEFAULT,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: "#FF231F7C",
        }),
      ]);
      if (!cancelled) {
        storage.set(
          NOTIFICATION_CHANNELS_VERSION_KEY,
          NOTIFICATION_CHANNELS_VERSION,
        );
      }
    };

    const run = () => {
      void createChannels().catch(() =>
        writeErrorLog("Failed to create notification channels"),
      );
    };

    if (sessionKey && startupReady === sessionKey) {
      run();
      return () => {
        cancelled = true;
      };
    }

    const timer = setTimeout(run, NOTIFICATION_CHANNELS_FALLBACK_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sessionKey, startupReady]);

  const isAdministrator = !!user?.Policy?.IsAdministrator;
  const registerNotifications = useCallback(
    async (owner: string, isActive: () => boolean) => {
      const isCurrent = () => isActive() && sessionRef.current === owner;
      const granted = await checkAndRequestPermissions();
      store.set(notificationPermissionAtom, granted);
      if (!isCurrent()) return;
      if (!granted) {
        console.log(
          "Notification permissions not granted, skipping background fetch and push token registration.",
        );
        return;
      }

      if (!Platform.isTV && isAdministrator) {
        await registerBackgroundFetchAsyncSessions();
      }

      if (!isCurrent()) return;
      // only create push token for real devices (pointless for emulators)
      if (Device.isDevice) {
        const token = await Notifications?.getExpoPushTokenAsync({
          // Read from config so this can never drift from app.json again. The literal
          // here was UPSTREAM's project id: push tokens were being minted against
          // Streamyfin's EAS project, not ours.
          projectId:
            Constants.expoConfig?.extra?.eas?.projectId ??
            "f86e16f3-c729-4e85-9acc-34a37f67ef07",
        });
        if (token && isCurrent()) {
          setExpoPushToken({ token, sessionKey: owner });
          // Request notifications register this token with the website (plan 5.10).
          store.set(expoPushTokenAtom, token.data);
        }
      }
    },
    [isAdministrator],
  );

  useEffect(() => {
    if (Platform.isTV || !sessionKey || startupReady !== sessionKey) return;
    const attemptKey = JSON.stringify([
      sessionKey,
      !!user?.Policy?.IsAdministrator,
    ]);
    if (registrationAttempts.current.has(attemptKey)) return;
    let complete = false;
    let active = true;
    const cancel = startSessionRegistration({
      register: async () => {
        registrationAttempts.current.add(attemptKey);
        await registerNotifications(sessionKey, () => active);
      },
      isCurrent: () => sessionRef.current === sessionKey,
      onComplete: () => {
        complete = true;
      },
      onError: (reason) => {
        registrationAttempts.current.delete(attemptKey);
        writeErrorLog("Failed to register notifications", reason);
      },
    });
    return () => {
      active = false;
      cancel();
      if (!complete) registrationAttempts.current.delete(attemptKey);
    };
  }, [
    sessionKey,
    startupReady,
    user?.Policy?.IsAdministrator,
    registerNotifications,
  ]);

  useEffect(() => {
    if (!Platform.isTV) {
      notificationListener.current =
        Notifications?.addNotificationReceivedListener(
          (notification: Notification) => {
            const data = notification.request.content.data;
            if (isRequestKind(data)) {
              // Never logged; wakes one request sync when it is this person's (plan 5.10 step 3).
              onRequestNotificationReceived(data);
              return;
            }
            // Log only the title — serializing the whole notification touches
            // the deprecated dataString getter (deprecation warning) and dumps
            // noisy payloads into the console.
            console.log(
              "Notification received while app running:",
              notification.request.content.title,
            );
          },
        );

      responseListener.current =
        Notifications?.addNotificationResponseReceivedListener(
          (response: NotificationResponse) => {
            // Currently the notifications supported by the plugin will send data for deep links.
            const { title, data } = response.notification.request.content;
            if (isRequestKind(data)) {
              void handleRequestNotificationTap(
                response.notification.request.identifier,
                data,
                openRequestRowRef.current,
              );
              return;
            }
            writeInfoLog(`Notification ${title} opened`, data);

            let url: any;
            const type = (data?.type ?? "").toString().toLowerCase();
            const itemId = data?.id;

            switch (type) {
              case "movie":
                url = `/(auth)/(tabs)/home/items/page?id=${itemId}`;
                break;
              case "episode":
                // `/(auth)/(tabs)/${from}/items/page?id=${item.Id}`;
                // We just clicked a notification for an individual episode.
                if (itemId) {
                  url = `/(auth)/(tabs)/home/items/page?id=${itemId}`;
                  // summarized season notification for multiple episodes. Bring them to series season
                } else {
                  const seriesId = data?.seriesId;
                  const seasonIndex = data?.seasonIndex;
                  if (seasonIndex) {
                    url = `/(auth)/(tabs)/home/series/${seriesId}?seasonIndex=${seasonIndex}`;
                  } else {
                    url = `/(auth)/(tabs)/home/series/${seriesId}`;
                  }
                }
                break;
            }

            writeInfoLog(`Notification attempting to redirect to ${url}`);
            if (url) {
              router.push(url);
            }
          },
        );

      return () => {
        notificationListener.current?.remove();
        responseListener.current?.remove();
      };
    }
  }, [router]);

  return null;
}

function Layout() {
  return (
    <QueryClientProvider client={queryClient}>
      <JellyfinProvider offlinePersister={mmkvPersister}>
        <RootSessionEffects />
        <InactivityProvider>
          <WifiSsidProvider>
            <ServerUrlProvider>
              <NetworkStatusProvider>
                <PlaySettingsProvider>
                  <LogProvider>
                    <WebSocketProvider>
                      <DownloadProvider>
                        <NativePlayerProvider>
                          <GlobalModalProvider>
                            <BottomSheetModalProvider>
                              <IntroSheetProvider>
                                <ThemeProvider value={DarkTheme}>
                                  <SystemBars style='light' hidden={false} />
                                  <KeyedItemActionSheetHost />
                                  <Stack
                                    initialRouteName='(auth)/(tabs)'
                                    screenListeners={ROOT_SCREEN_LISTENERS}
                                  >
                                    <Stack.Screen
                                      name='(auth)/(tabs)'
                                      options={TABS_SCREEN_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='(auth)/player'
                                      options={PLAYER_SCREEN_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='login'
                                      options={LOGIN_SCREEN_OPTIONS}
                                    />
                                    <Stack.Screen name='+not-found' />
                                    <Stack.Screen
                                      name='(auth)/tv-option-modal'
                                      options={TV_MODAL_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-subtitle-modal'
                                      options={TV_MODAL_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-request-modal'
                                      options={TV_MODAL_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-season-select-modal'
                                      options={TV_MODAL_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-series-season-modal'
                                      options={TV_MODAL_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='tv-account-action-modal'
                                      options={TV_MODAL_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='tv-account-select-modal'
                                      options={TV_MODAL_OPTIONS}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-user-switch-modal'
                                      options={TV_MODAL_OPTIONS}
                                    />
                                  </Stack>
                                  <ChristmasSnowfall />
                                  {Platform.OS === "ios" && !Platform.isTV && (
                                    <SeasonalAppIcon />
                                  )}
                                  <Toaster
                                    duration={4000}
                                    toastOptions={TOAST_OPTIONS}
                                    closeButton
                                  />
                                  {!Platform.isTV && <GlobalModal />}
                                  {!Platform.isTV && <ConfirmDeleteHost />}
                                  {!Platform.isTV && (
                                    <PendingAccountSaveModal />
                                  )}
                                  {Platform.OS === "android" &&
                                    !Platform.isTV && <AppUpdatePrompt />}
                                </ThemeProvider>
                              </IntroSheetProvider>
                            </BottomSheetModalProvider>
                            {/* The iPhone-style menu card on Android phones,
                                after the sheet provider so it sits above
                                bottom sheets and the player. */}
                            {Platform.OS === "android" && !Platform.isTV && (
                              <MenuPopoverHost />
                            )}
                          </GlobalModalProvider>
                        </NativePlayerProvider>
                      </DownloadProvider>
                    </WebSocketProvider>
                  </LogProvider>
                </PlaySettingsProvider>
              </NetworkStatusProvider>
            </ServerUrlProvider>
          </WifiSsidProvider>
        </InactivityProvider>
      </JellyfinProvider>
    </QueryClientProvider>
  );
}
