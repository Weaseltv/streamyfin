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
import { onlineManager, QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import * as BackgroundTask from "expo-background-task";
import Constants from "expo-constants";
import * as Device from "expo-device";
import { Image } from "expo-image";
import { DarkTheme, ThemeProvider } from "expo-router/react-navigation";
import { AppState, Platform } from "react-native";
import { AppUpdatePrompt } from "@/components/AppUpdatePrompt";
import { ConfirmDeleteHost } from "@/components/common/ConfirmDeleteHost";
import { GlobalModal } from "@/components/GlobalModal";
import { PendingAccountSaveModal } from "@/components/PendingAccountSaveModal";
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
import {
  createOfflinePersister,
  isOfflineCatalogKey,
} from "@/utils/query/offlinePersistence";
import { playbackRefreshQueue } from "@/utils/query/playbackRefresh";
import {
  handleRequestNotificationTap,
  onRequestNotificationReceived,
} from "@/utils/requestStatus/native/pushHandling";
import { isRequestKind } from "@/utils/requestStatus/pushPayload";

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

// Keep the splash screen visible while we fetch resources
SplashScreen.preventAutoHideAsync();

// Set the animation options. This is optional.
SplashScreen.setOptions({
  duration: 500,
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
        console.log("Notification permissions granted.");
      } else {
        writeToLog("ERROR", "Notification permissions denied.");
        console.log("Notification permissions denied.");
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
        console.log("Notification permissions denied (already asked before).");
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
  Appearance.setColorScheme("dark");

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
      staleTime: 0, // Always stale - triggers background refetch on mount
      gcTime: 1000 * 60 * 60 * 24, // 24 hours - keep in cache for offline
      networkMode: "offlineFirst", // Return cache first, refetch if online
      refetchOnMount: true, // Refetch when component mounts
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
    scheduleIdle: (callback) => {
      const handle = requestIdleCallback(callback, { timeout: 5000 });
      return () => cancelIdleCallback(handle);
    },
  },
);

function Layout() {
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
  }, [preferedLanguage, i18n]);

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

  useEffect(() => {
    const createChannels = async () => {
      if (Platform.OS === "android") {
        await Notifications?.setNotificationChannelAsync("default", {
          name: "default",
        });

        // Request updates (ready, couldn't be added): high importance so they show a banner; the
        // website sends this channel id (plan 5.10 step 7).
        await Notifications?.setNotificationChannelAsync("request-updates", {
          name: "Request updates",
          importance: Notifications.AndroidImportance.HIGH,
        });

        // Create dedicated channel for download notifications
        await Notifications?.setNotificationChannelAsync("downloads", {
          name: "Downloads",
          importance: Notifications.AndroidImportance.DEFAULT,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: "#FF231F7C",
        });
      }
    };
    if (!Platform.isTV)
      void createChannels().catch(() =>
        writeErrorLog("Failed to create notification channels"),
      );
  }, []);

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

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: mmkvPersister,
        maxAge: 1000 * 60 * 60 * 24, // 24 hours max cache age
        dehydrateOptions: {
          shouldDehydrateQuery: (query) => {
            if (query.state.status !== "success") return false;
            if (query.options.gcTime === 0) return false;
            return isOfflineCatalogKey(query.queryKey);
          },
        },
      }}
    >
      <JellyfinProvider>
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
                                  <ItemActionSheetHost
                                    key={user?.Id ?? "signed-out"}
                                  />
                                  <Stack
                                    initialRouteName='(auth)/(tabs)'
                                    screenListeners={({ navigation }) => ({
                                      transitionEnd: () => {
                                        // Also covers a route replacement/logout: release only
                                        // after a real native transition and when no player remains.
                                        if (
                                          !navigation
                                            .getState()
                                            .routes.some(
                                              (route) =>
                                                route.name === "(auth)/player",
                                            )
                                        ) {
                                          playbackRefreshQueue(
                                            queryClient,
                                          ).close();
                                        }
                                      },
                                    })}
                                  >
                                    <Stack.Screen
                                      name='(auth)/(tabs)'
                                      options={{
                                        freezeOnBlur: !Platform.isTV,
                                        headerShown: false,
                                        title: "",
                                        header: () => null,
                                      }}
                                    />
                                    <Stack.Screen
                                      name='(auth)/player'
                                      options={{
                                        headerShown: false,
                                        title: "",
                                        header: () => null,
                                      }}
                                    />
                                    <Stack.Screen
                                      name='login'
                                      options={{
                                        headerShown: Platform.isTV,
                                        title: "",
                                        headerTransparent:
                                          Platform.OS === "ios",
                                      }}
                                    />
                                    <Stack.Screen name='+not-found' />
                                    <Stack.Screen
                                      name='(auth)/tv-option-modal'
                                      options={{
                                        headerShown: false,
                                        presentation: "transparentModal",
                                        animation: "fade",
                                      }}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-subtitle-modal'
                                      options={{
                                        headerShown: false,
                                        presentation: "transparentModal",
                                        animation: "fade",
                                      }}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-request-modal'
                                      options={{
                                        headerShown: false,
                                        presentation: "transparentModal",
                                        animation: "fade",
                                      }}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-season-select-modal'
                                      options={{
                                        headerShown: false,
                                        presentation: "transparentModal",
                                        animation: "fade",
                                      }}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-series-season-modal'
                                      options={{
                                        headerShown: false,
                                        presentation: "transparentModal",
                                        animation: "fade",
                                      }}
                                    />
                                    <Stack.Screen
                                      name='tv-account-action-modal'
                                      options={{
                                        headerShown: false,
                                        presentation: "transparentModal",
                                        animation: "fade",
                                      }}
                                    />
                                    <Stack.Screen
                                      name='tv-account-select-modal'
                                      options={{
                                        headerShown: false,
                                        presentation: "transparentModal",
                                        animation: "fade",
                                      }}
                                    />
                                    <Stack.Screen
                                      name='(auth)/tv-user-switch-modal'
                                      options={{
                                        headerShown: false,
                                        presentation: "transparentModal",
                                        animation: "fade",
                                      }}
                                    />
                                  </Stack>
                                  {Platform.OS === "ios" && !Platform.isTV && (
                                    <ChristmasSnowfall />
                                  )}
                                  <Toaster
                                    duration={4000}
                                    toastOptions={{
                                      style: {
                                        backgroundColor: "#262626",
                                        borderColor: "#363639",
                                        borderWidth: 1,
                                      },
                                      titleStyle: {
                                        color: "white",
                                      },
                                    }}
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
    </PersistQueryClientProvider>
  );
}
