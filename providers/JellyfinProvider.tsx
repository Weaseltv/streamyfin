import "@/augmentations";
import { type Api, Jellyfin } from "@jellyfin/sdk";
import type { UserDto } from "@jellyfin/sdk/lib/generated-client/models";
import {
  getItemsApi,
  getTvShowsApi,
  getUserApi,
} from "@jellyfin/sdk/lib/utils/api";
import {
  hydrate,
  onlineManager,
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import axios, { AxiosError } from "axios";
import { router as appRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { atom, useAtom, useAtomValue } from "jotai";
import type React from "react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { AppState, InteractionManager, Platform } from "react-native";
import { getDeviceName } from "react-native-device-info";
import { toast } from "sonner-native";
import { JELLYFIN_CLIENT_NAME } from "@/constants/Client";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import { useInterval } from "@/hooks/useInterval";
import {
  clearJellyseerrStorageData,
  JellyseerrApi,
  storeJellyseerrUser,
} from "@/hooks/useJellyseerr";
import {
  confirmRequestPolicy,
  registerPolicyRefresh,
  requestPolicyAtom,
} from "@/utils/atoms/requestPolicy";
import {
  effectiveSettingsAtom,
  useSettingsActions,
} from "@/utils/atoms/settings";
import {
  startupReadySessionAtom,
  startupSessionKey,
} from "@/utils/atoms/startupReady";
import { needsFirstAvatar } from "@/utils/avatars/avatarCatalog";
import { getIntegrationHeaders } from "@/utils/customHeaders";
import { getOrSetDeviceId } from "@/utils/device";
import { createApiWithCustomHeaders } from "@/utils/jellyfin/createApi";
import { subtitleModeFromProfile } from "@/utils/jellyfin/userConfiguration";
import { writeErrorLog, writeInfoLog } from "@/utils/log";
import { storage } from "@/utils/mmkv";
import { isAdultOnlyRoute } from "@/utils/profiles/navigation";
import {
  clearBiometricsCache,
  forgetProfileBiometric,
  grantIsCurrent,
  isKidProtected,
  isPhoneKid,
  type KidSignIn,
  lockProfile,
  type PhoneProfile,
  type PreparedProfile,
  phoneProfilesEnabled,
  preparePhoneProfile,
  profilesFor,
  recordCeiling,
  requiresParent,
  savePhoneProfile,
} from "@/utils/profiles/phoneProfiles";
import {
  OFFLINE_CACHE_KEY,
  type OfflinePersister,
  offlineCacheScope,
} from "@/utils/query/offlinePersistence";
import {
  clearUserViewsSnapshot,
  userViewsQuery,
} from "@/utils/query/userViews";
import { seerrExchanges } from "@/utils/requestStatus/exchangeQueue";
import {
  resetPushState,
  unregisterBeforeSignOut,
} from "@/utils/requestStatus/native/push";
import { passwordSignIn } from "@/utils/requestStatus/native/signIn";
import { policySessionKey } from "@/utils/requestStatus/policy";
import { clearAllQueueSnapshots } from "@/utils/requestStatus/queueSnapshotCache";
import { isConfirmedAdult } from "@/utils/requestStatus/visibility";
import {
  type AccountSecurityType,
  addAccountToServer,
  addServerToList,
  deleteAccountCredential,
  getAccountCredential,
  hashPIN,
  migrateToMultiAccount,
  saveAccountCredential,
  updateAccountToken,
} from "@/utils/secureCredentials";
import { isPlayerRouteAtom } from "@/utils/snowfallTransition";
import { store } from "@/utils/store";
import { loadStreamingCollections } from "@/utils/streamingCollections";
import { loadStreamingOrder } from "@/utils/streamingOrder";
import { forgetTappedCards } from "@/utils/tappedCard";
import { clearTappedSeerrCards } from "@/utils/tappedSeerrCard";
import { clearTVDiscoverySafely } from "@/utils/tvDiscovery/sync";
import { APP_VERSION } from "@/utils/version";
import { clearWeaselSeerrRefusal } from "@/utils/weaselSeerrRefusal";

interface Server {
  address: string;
}

/** Server URLs compare equal regardless of trailing slashes. */
const sameServerUrl = (a: string | null | undefined, b: string) =>
  (a ?? "").replace(/\/+$/, "") === b.replace(/\/+$/, "");

const PLUGIN_FOREGROUND_COOLDOWN_MS = 10 * 60 * 1000;
const PLUGIN_STARTUP_FALLBACK_MS = 6_000;
const CACHED_DEVICE_NAME_KEY = "cachedDeviceName";

/**
 * Tracks when a live server call (e.g. `getCurrentUser`) last succeeded for a
 * given server URL so `NetworkStatusProvider` can skip redundant startup
 * `/System/Info/Public` probes within 10s.
 */
const lastServerConfirmedAt = new Map<string, number>();

export function noteServerReachable(basePath: string | null | undefined): void {
  if (!basePath) return;
  lastServerConfirmedAt.set(basePath.replace(/\/+$/, ""), Date.now());
}

export function wasServerRecentlyConfirmed(
  basePath: string | null | undefined,
  withinMs = 10_000,
): boolean {
  if (!basePath) return false;
  const at = lastServerConfirmedAt.get(basePath.replace(/\/+$/, ""));
  return at !== undefined && Date.now() - at < withinMs;
}

/**
 * Tracks in-flight startup `getCurrentUser` validation promises per server URL
 * so `NetworkStatusProvider` can await the live validation already in flight
 * instead of firing a redundant `/System/Info/Public` cold probe. Resolves
 * `true` on any HTTP response (server reachable) and `false` on network error
 * so offline detection is never weakened.
 */
const inflightServerValidations = new Map<string, Promise<boolean>>();

export function markServerValidationInFlight(
  basePath: string | null | undefined,
  promise: Promise<unknown>,
): void {
  if (!basePath) return;
  const key = basePath.replace(/\/+$/, "");
  const tracked = promise.then(
    () => {
      noteServerReachable(key);
      return true;
    },
    (error) => {
      if (axios.isAxiosError(error) && error.response) {
        noteServerReachable(key);
        return true;
      }
      return false;
    },
  );
  inflightServerValidations.set(key, tracked);
  void tracked.finally(() => {
    if (inflightServerValidations.get(key) === tracked) {
      inflightServerValidations.delete(key);
    }
  });
}

export function getInflightServerValidation(
  basePath: string | null | undefined,
): Promise<boolean> | undefined {
  if (!basePath) return undefined;
  return inflightServerValidations.get(basePath.replace(/\/+$/, ""));
}

function getCachedDeviceName(): string {
  const cached = storage.getString(CACHED_DEVICE_NAME_KEY);
  if (cached) return cached;
  return Platform.OS === "android"
    ? Platform.isTV
      ? "Android TV"
      : "Android"
    : Platform.isTV
      ? "Apple TV"
      : "iOS";
}

const sharedDeviceId = (() => {
  try {
    return getOrSetDeviceId();
  } catch {
    return undefined;
  }
})();

const sharedJellyfin = (() => {
  try {
    const id = sharedDeviceId ?? getOrSetDeviceId();
    return new Jellyfin({
      clientInfo: { name: JELLYFIN_CLIENT_NAME, version: APP_VERSION },
      deviceInfo: {
        name: getCachedDeviceName(),
        id,
      },
    });
  } catch (e) {
    console.error("Failed to initialize Jellyfin synchronously:", e);
    return undefined;
  }
})();

/**
 * Profiles whose credential metadata and token already match what is saved in
 * Keychain + MMKV, so `enterPhoneProfile` can skip a redundant Keychain write.
 */
const unchangedProfileCredentials = new WeakSet<PreparedProfile>();

interface OptimisticAdultBoot {
  serverUrl: string;
  token: string;
  user: UserDto & { Id: string };
  account: PhoneProfile;
}

/**
 * Strictly gated optimistic cold boot for a single unlocked adult profile on
 * phones. Never triggers if there is more than one profile, any kid ceiling,
 * an account PIN, device kid protection, missing/disabled Policy, or a
 * non-null `MaxParentalRating`. Background live validation still runs and
 * tears down fail-closed on 401/403, PIN addition, or policy change, while
 * `requestPolicyAtom` stays unconfirmed until live `getCurrentUser` resolves.
 */
function readOptimisticAdultColdBoot(): OptimisticAdultBoot | null {
  if (!phoneProfilesEnabled) return null;
  try {
    if (isKidProtected()) return null;
    const token = storage.getString("token") || null;
    const serverUrl = storage.getString("serverUrl") || null;
    if (!token || !serverUrl) return null;
    const storedUser = getUserFromStorage();
    if (
      !storedUser?.Id ||
      !storedUser.Policy ||
      storedUser.Policy.MaxParentalRating != null ||
      storedUser.Policy.IsDisabled
    ) {
      return null;
    }
    const saved = profilesFor(serverUrl);
    if (
      saved.length !== 1 ||
      saved[0].userId !== storedUser.Id ||
      saved[0].ceiling !== null ||
      saved[0].hasAccountPin !== false
    ) {
      return null;
    }
    if (profilesFor().some((p) => p.ceiling !== null)) {
      return null;
    }
    return {
      serverUrl,
      token,
      user: storedUser as UserDto & { Id: string },
      account: saved[0],
    };
  } catch {
    return null;
  }
}

const optimisticAdultBoot = readOptimisticAdultColdBoot();

const initialApi = (() => {
  if (!sharedJellyfin) return null;
  if (phoneProfilesEnabled) {
    if (!optimisticAdultBoot) return null;
    try {
      return createApiWithCustomHeaders(
        sharedJellyfin,
        optimisticAdultBoot.serverUrl,
        optimisticAdultBoot.token,
      );
    } catch (e) {
      console.error("Failed to initialize optimistic API synchronously:", e);
      return null;
    }
  }
  try {
    const token = storage.getString("token") || null;
    const serverUrl = storage.getString("serverUrl") || null;
    if (serverUrl && token) {
      return createApiWithCustomHeaders(sharedJellyfin, serverUrl, token);
    }
  } catch (e) {
    console.error("Failed to initialize API synchronously:", e);
  }
  return null;
})();

const initialUser = (() => {
  if (phoneProfilesEnabled) {
    return initialApi && optimisticAdultBoot ? optimisticAdultBoot.user : null;
  }
  try {
    // Only return a stored user if we also have a token. Otherwise the
    // user atom would be populated while the api atom is null (e.g. after
    // a logout that left stale user JSON in storage), which causes
    // useProtectedRoute to keep us inside the (auth) group instead of
    // redirecting to /login.
    const token = storage.getString("token");
    if (!token) return null;
    const userStr = storage.getString("user");
    if (userStr) {
      return JSON.parse(userStr) as UserDto;
    }
  } catch (e) {
    console.error("Failed to parse initial user synchronously:", e);
  }
  return null;
})();

/** Prefetch Adult Home Wave-1 queries during login/profile transition. Never called for kids. */
function prefetchAdultHomeWave1(
  queryClient: QueryClient,
  api: Api,
  userId: string,
): void {
  if (Platform.isTV || !onlineManager.isOnline()) return;

  void queryClient.prefetchQuery(userViewsQuery(api, userId));
  void queryClient.prefetchQuery({
    queryKey: ["home", "streaming", api.basePath, userId],
    queryFn: ({ signal }) =>
      loadStreamingCollections(api, userId, signal, loadStreamingOrder(userId)),
    staleTime: Freshness.catalog,
  });

  const merged = store.get(
    effectiveSettingsAtom,
  ).mergeNextUpAndContinueWatching;
  if (merged) {
    void queryClient.prefetchInfiniteQuery({
      queryKey: ["home", "continueAndNextUp"],
      initialPageParam: 0,
      staleTime: Freshness.progression,
      queryFn: async ({ signal }) => {
        const [resumeResponse, nextUpResponse] = await Promise.all([
          getItemsApi(api).getResumeItems(
            {
              userId,
              enableImageTypes: ["Primary", "Backdrop", "Thumb"],
              imageTypeLimit: 1,
              enableTotalRecordCount: false,
              mediaTypes: ["Video"],
              includeItemTypes: ["Movie", "Episode"],
              startIndex: 0,
              limit: 20,
            },
            { signal },
          ),
          getTvShowsApi(api).getNextUp(
            {
              userId,
              startIndex: 0,
              limit: 20,
              enableImageTypes: ["Primary", "Backdrop", "Thumb"],
              imageTypeLimit: 1,
              enableTotalRecordCount: false,
              enableResumable: false,
            },
            { signal },
          ),
        ]);
        const resumeItems = resumeResponse.data.Items || [];
        const nextUpItems = nextUpResponse.data.Items || [];
        const resumingSeries = new Set(
          resumeItems.map((item) => item.SeriesId).filter(Boolean),
        );
        const combined = [
          ...resumeItems,
          ...nextUpItems.filter(
            (item) => !item.SeriesId || !resumingSeries.has(item.SeriesId),
          ),
        ];
        combined.sort((a, b) => {
          const dateA = a.UserData?.LastPlayedDate || a.DateCreated || "";
          const dateB = b.UserData?.LastPlayedDate || b.DateCreated || "";
          return new Date(dateB).getTime() - new Date(dateA).getTime();
        });
        const seen = new Set<string>();
        return combined
          .filter((item) => {
            if (!item.Id || seen.has(item.Id)) return false;
            seen.add(item.Id);
            return true;
          })
          .slice(0, 10);
      },
    });
  } else {
    void queryClient.prefetchInfiniteQuery({
      queryKey: ["home", "resumeItems"],
      initialPageParam: 0,
      staleTime: Freshness.progression,
      queryFn: async ({ signal }) =>
        (
          await getItemsApi(api).getResumeItems(
            {
              userId,
              enableImageTypes: ["Primary", "Backdrop", "Thumb"],
              imageTypeLimit: 1,
              enableTotalRecordCount: false,
              mediaTypes: ["Video"],
              includeItemTypes: ["Movie", "Episode"],
              startIndex: 0,
              limit: 10,
            },
            { signal },
          )
        ).data.Items || [],
    });
    void queryClient.prefetchInfiniteQuery({
      queryKey: ["home", "nextUp-all"],
      initialPageParam: 0,
      staleTime: Freshness.progression,
      queryFn: async ({ signal }) =>
        (
          await getTvShowsApi(api).getNextUp(
            {
              userId,
              startIndex: 0,
              limit: 10,
              enableImageTypes: ["Primary", "Backdrop", "Thumb"],
              imageTypeLimit: 1,
              enableTotalRecordCount: false,
              enableResumable: false,
            },
            { signal },
          )
        ).data.Items || [],
    });
  }
}

export const apiAtom = atom<Api | null>(initialApi);
export const userAtom = atom<UserDto | null>(initialUser);
export const wsAtom = atom<WebSocket | null>(null);

function isUserEffectivelyEqual(
  prev: UserDto | null | undefined,
  next: UserDto,
): boolean {
  if (!prev) return false;
  if (prev === next) return true;
  return (
    prev.Id === next.Id &&
    prev.Name === next.Name &&
    prev.ServerId === next.ServerId &&
    (prev.PrimaryImageTag ?? null) === (next.PrimaryImageTag ?? null) &&
    JSON.stringify(prev.Policy ?? null) ===
      JSON.stringify(next.Policy ?? null) &&
    JSON.stringify(prev.Configuration ?? null) ===
      JSON.stringify(next.Configuration ?? null)
  );
}

/**
 * Updates `userAtom` and persists `"user"` in MMKV only when meaningful user
 * fields changed (ignoring volatile timestamps like `LastActivityDate`).
 * Prevents redundant root-wide re-renders during startup validation while
 * callers still invoke `confirmRequestPolicy` unconditionally.
 */
export function setUserIfChanged(next: UserDto): boolean {
  const prev = store.get(userAtom);
  if (isUserEffectivelyEqual(prev, next)) {
    return false;
  }
  storage.set("user", JSON.stringify(next));
  store.set(userAtom, next);
  return true;
}
export const pendingPhoneProfileAtom = atom<PreparedProfile | null>(null);
export const cacheVersionAtom = atom<number>(0);
// Set by a login flow that wants the account saved: the protection picker
// shows AFTER the session is authorized (the login screen unmounts on
// success, so the modal lives at the root — see PendingAccountSaveModal).
export const pendingAccountSaveAtom = atom<{ serverName?: string } | null>(
  null,
);

interface LoginOptions {
  saveAccount?: boolean;
  securityType?: AccountSecurityType;
  pinCode?: string;
}

interface JellyfinContextValue {
  discoverServers: (url: string) => Promise<Server[]>;
  setServer: (server: Server) => Promise<void>;
  removeServer: () => void;
  login: (
    username: string,
    password: string,
    serverName?: string,
    options?: LoginOptions,
  ) => Promise<void>;
  saveCurrentAccount: (options?: {
    securityType?: AccountSecurityType;
    pinCode?: string;
    serverName?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  initiateQuickConnect: () => Promise<string | undefined>;
  stopQuickConnectPolling: () => void;
  pollQuickConnectNow: () => Promise<boolean | undefined>;
  loginWithSavedCredential: (
    serverUrl: string,
    userId: string,
  ) => Promise<void>;
  loginWithPassword: (
    serverUrl: string,
    username: string,
    password: string,
  ) => Promise<void>;
  removeSavedCredential: (serverUrl: string, userId: string) => Promise<void>;
  switchServerUrl: (newUrl: string) => void;
  openProfileChooser: () => void;
  prepareSavedProfile: (profile: PhoneProfile) => Promise<PreparedProfile>;
  enterPhoneProfile: (
    profile: PreparedProfile,
    isCurrent: () => boolean,
    parent?: PreparedProfile,
  ) => Promise<void>;
  addPhoneKid: (
    parent: PreparedProfile,
    kid: KidSignIn,
    isCurrent: () => boolean,
  ) => Promise<void>;
  cancelPendingProfile: () => void;
}

const JellyfinContext = createContext<JellyfinContextValue | undefined>(
  undefined,
);

export const JellyfinProvider: React.FC<{
  children: ReactNode;
  offlinePersister?: OfflinePersister;
}> = ({ children, offlinePersister }) => {
  const jellyfin = sharedJellyfin;
  const deviceId = sharedDeviceId;

  // Refresh the cached device name asynchronously after startup so cold boot
  // never blocks on synchronous Binder IPC (`getDeviceNameSync`).
  useEffect(() => {
    let cancelled = false;
    const interaction = InteractionManager.runAfterInteractions(() => {
      if (cancelled) return;
      void getDeviceName()
        .then((name) => {
          if (cancelled || !name) return;
          if (storage.getString(CACHED_DEVICE_NAME_KEY) !== name) {
            storage.set(CACHED_DEVICE_NAME_KEY, name);
          }
          if (sharedJellyfin) {
            sharedJellyfin.deviceInfo.name = name;
          }
        })
        .catch(() => {});
    });
    return () => {
      cancelled = true;
      interaction.cancel();
    };
  }, []);

  const { t } = useTranslation();

  const [api, setApi] = useAtom(apiAtom);
  const [user, setUser] = useAtom(userAtom);
  const [isPolling, setIsPolling] = useState<boolean>(false);
  const [secret, setSecret] = useState<string | null>(null);
  const { updateSettings, setPluginSettings, refreshStreamyfinPluginSettings } =
    useSettingsActions();
  const queryClient = useQueryClient();
  const offlinePersisterRef = useRef(offlinePersister);
  offlinePersisterRef.current = offlinePersister;

  // Apply the phone account's subtitle mode at login/session restoration, not
  // only after visiting Audio & subtitles. This replaces an older cached Smart
  // factory default for untouched profiles and restores explicit account modes
  // on a fresh installation or account switch. Never write the profile here.
  useEffect(() => {
    if (Platform.isTV) return;
    const subtitleMode = subtitleModeFromProfile(
      user?.Configuration?.SubtitleMode,
      false,
    );
    if (subtitleMode !== undefined) updateSettings({ subtitleMode });
  }, [user, updateSettings]);

  // --- Session-expiry handling ----------------------------------------------
  // When the server revokes the token (e.g. the device/session is deleted), a
  // 401 can surface from any authenticated request. Without central handling
  // the dead token stays in storage, so every reload re-fires authed calls →
  // 401 spam + uncaught rejections, and the app lingers in a half-authenticated
  // state. A single response interceptor on the authenticated api clears the
  // session on the first 401 so the app drops cleanly to the login screen.
  const sessionExpiredRef = useRef(false);
  const sessionGeneration = useRef(0);
  const quickConnectSecret = useRef<string | null>(null);
  const exchangingSecret = useRef<string | null>(null);

  const activateSessionScope = useCallback(
    (
      serverUrl: string,
      userId: string | null | undefined,
      ceiling: number | null,
      keepCache: boolean,
    ) => {
      const persister = offlinePersisterRef.current;
      const nextScope = offlineCacheScope(serverUrl, userId, ceiling);
      if (
        !keepCache ||
        (persister && persister.getActiveScope() !== nextScope)
      ) {
        if (persister && persister.getActiveScope() !== nextScope) {
          persister.flush();
          persister.setActiveScope(null);
        }
        queryClient.clear();
        if (persister && nextScope) {
          persister.setActiveScope(nextScope);
          const restored = persister.restoreBootClientForScope(nextScope);
          if (restored?.clientState) {
            hydrate(queryClient, restored.clientState);
          }
        }
      }
    },
    [queryClient],
  );

  // Shared teardown for manual logout, profile switch, AND forced session
  // expiry — keeping it in one place prevents paths from drifting.
  // - Multi-profile switch / chooser: flush outgoing user -> setActiveScope(null)
  //   -> queryClient.clear() so outgoing user's scoped MMKV cache survives for
  //   instant re-entry with zero cross-profile in-memory bleed.
  // - Explicit sign-out / forced expiry: pass `wipeScope` + `wipeLegacy: true`
  //   to delete the outgoing user's scoped MMKV snapshot AND any legacy key.
  const clearSessionState = useCallback(
    async (options?: { wipeScope?: string | null; wipeLegacy?: boolean }) => {
      // All synchronous teardown first: if anything async fails or resolves
      // late (user may already be re-authenticating), session/cache state is
      // already gone.
      sessionGeneration.current++;
      const persister = offlinePersisterRef.current;
      if (persister) {
        if (!options?.wipeScope) {
          persister.flush();
        }
        persister.setActiveScope(null);
        if (options?.wipeScope) {
          persister.removeScope(options.wipeScope);
        }
      }
      if (options?.wipeLegacy) {
        persister?.removeScope(null);
        storage.remove(OFFLINE_CACHE_KEY);
      }
      storage.remove("token");
      storage.remove("user");
      clearTVDiscoverySafely();
      setUser(null);
      setApi(null);
      // Request access ends with the session; a running request sign-in is
      // abandoned so its answer is never saved for the next person.
      store.set(requestPolicyAtom, null);
      seerrExchanges.cancel();
      // A forced expiry sends no DELETE (the website couldn't verify the token).
      resetPushState();
      clearAllQueueSnapshots(storage);
      forgetTappedCards();
      clearTappedSeerrCards();
      setPluginSettings(undefined);
      queryClient.clear();

      try {
        clearJellyseerrStorageData();
        updateSettings({ jellyseerrServerUrl: undefined });
      } catch (e) {
        writeErrorLog(
          `Failed to clear Jellyseerr data: ${e instanceof Error ? e.message : e}`,
        );
      }
    },
    [setUser, setApi, setPluginSettings, updateSettings, queryClient],
  );

  const handleSessionExpired = useCallback(() => {
    if (sessionExpiredRef.current) return; // run once per session
    sessionExpiredRef.current = true;
    const currentApi = store.get(apiAtom);
    const currentUser = store.get(userAtom);
    const scope = offlineCacheScope(
      currentApi?.basePath,
      currentUser?.Id,
      phoneProfilesEnabled
        ? (currentUser?.Policy?.MaxParentalRating ?? null)
        : null,
    );
    clearSessionState({ wipeScope: scope, wipeLegacy: true }).catch((e) =>
      writeErrorLog(`Session-expiry cleanup failed: ${e?.message ?? e}`),
    );
  }, [clearSessionState]);

  useEffect(() => {
    // Only guard an authenticated session. A pre-auth api (login screen) keeps
    // its own handling — a wrong-password 401 is not a session expiry.
    if (!api?.accessToken) return;
    sessionExpiredRef.current = false; // re-arm for this fresh session
    const interceptorId = api.axiosInstance.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error?.response?.status === 401 && store.get(apiAtom) === api) {
          handleSessionExpired();
        }
        return Promise.reject(error);
      },
    );
    return () => {
      api.axiosInstance.interceptors.response.eject(interceptorId);
    };
  }, [api, handleSessionExpired]);

  const publishPhoneProfile = useCallback(
    (profile: PreparedProfile, keepCache: boolean) => {
      if (!jellyfin || !profile.api.accessToken)
        throw new Error("Sign this profile in again.");
      const { accessToken } = profile.api;
      const ceiling = profile.account.ceiling ?? null;
      recordCeiling(ceiling);
      const nextApi = createApiWithCustomHeaders(
        jellyfin,
        profile.account.serverUrl,
        accessToken,
        store.get(apiAtom),
        ceiling ?? undefined,
      );
      const nextUser = { ...profile.user, Name: profile.account.username };
      activateSessionScope(
        profile.account.serverUrl,
        profile.user.Id,
        ceiling,
        keepCache,
      );
      noteServerReachable(nextApi.basePath);
      if (storage.getString("serverUrl") !== profile.account.serverUrl) {
        storage.set("serverUrl", profile.account.serverUrl);
      }
      if (storage.getString("token") !== accessToken) {
        storage.set("token", accessToken);
      }
      confirmRequestPolicy(nextApi.basePath, accessToken, nextUser);
      if (store.get(apiAtom) !== nextApi) setApi(nextApi);
      setUserIfChanged(nextUser);
      if (store.get(pendingPhoneProfileAtom) !== null) {
        store.set(pendingPhoneProfileAtom, null);
      }
      // Kick off Adult Home Wave-1 queries during the login/switch route
      // transition (never for kids, and skipped on optimistic boot where Home
      // is already mounted and fetching on frame 1).
      if (!keepCache && ceiling === null) {
        prefetchAdultHomeWave1(queryClient, nextApi, profile.user.Id);
      }
      if (!profile.fresh && ceiling === null) {
        void import("@/utils/avatars/profilePicture")
          .then(({ assignMissingAvatar }) => {
            if (store.get(apiAtom) !== nextApi) return null;
            return assignMissingAvatar(nextApi, profile.user.Id, profile.user);
          })
          .then((updated) => {
            if (!updated || store.get(apiAtom) !== nextApi) return;
            const next = {
              ...nextUser,
              PrimaryImageTag: updated.PrimaryImageTag,
            };
            const { serverUrl, ...account } = profile.account;
            addAccountToServer(serverUrl, "", {
              ...account,
              primaryImageTag: updated.PrimaryImageTag ?? undefined,
            });
            storage.set("user", JSON.stringify(next));
            setUser(next);
          })
          .catch(() => {});
      }
    },
    [jellyfin, queryClient, setApi, setUser, activateSessionScope],
  );

  const prepareSavedProfileInternal = useCallback(
    async (
      account: PhoneProfile,
      options?: { knownToken?: string; tokenInKeychain?: boolean },
    ) => {
      if (!jellyfin) throw new Error("Could not reach WeaselPlex.");
      let token = options?.knownToken;
      let tokenInKeychain = options?.tokenInKeychain ?? false;
      if (!token) {
        const credential = await getAccountCredential(
          account.serverUrl,
          account.userId,
        );
        if (!credential) throw new Error("Sign this profile in again.");
        token = credential.token;
        tokenInKeychain = true;
      }
      const profileApi = createApiWithCustomHeaders(
        jellyfin,
        account.serverUrl,
        token,
      );
      try {
        const prepared = await preparePhoneProfile(profileApi, account);
        noteServerReachable(account.serverUrl);
        if (
          tokenInKeychain &&
          account.username === prepared.account.username &&
          account.ceiling === prepared.account.ceiling &&
          account.hasAccountPin === prepared.account.hasAccountPin &&
          account.primaryImageTag === prepared.account.primaryImageTag &&
          account.securityType === "none"
        ) {
          unchangedProfileCredentials.add(prepared);
        }
        return prepared;
      } catch (error) {
        if (
          account.ceiling != null &&
          axios.isAxiosError(error) &&
          error.response?.status === 401
        ) {
          await deleteAccountCredential(account.serverUrl, account.userId);
        }
        throw error;
      }
    },
    [jellyfin],
  );

  const prepareSavedProfile = useCallback(
    (account: PhoneProfile) => prepareSavedProfileInternal(account),
    [prepareSavedProfileInternal],
  );

  const enterPhoneProfile = useCallback(
    async (
      profile: PreparedProfile,
      isCurrent: () => boolean,
      parent?: PreparedProfile,
      keepCache = false,
    ) => {
      const generation = sessionGeneration.current;
      const check = () => {
        if (!isCurrent() || generation !== sessionGeneration.current) {
          throw new Error("Choose a profile again.");
        }
        const ceiling = profile.account.ceiling;
        if (ceiling === undefined)
          throw new Error("Sign this profile in again.");
        if (ceiling === null) {
          if (
            (profile.pinLength || isKidProtected()) &&
            !grantIsCurrent(profile)
          ) {
            throw new Error("Enter the grown-up PIN first.");
          }
        } else if (requiresParent(ceiling) && !grantIsCurrent(parent)) {
          throw new Error("A grown-up needs to unlock this profile.");
        }
      };
      check();
      const initial = profile.account.ceiling;
      if (initial !== null && Date.now() - profile.preparedAt >= 10_000) {
        const { data: latest } = await getUserApi(profile.api).getCurrentUser({
          timeout: 5_000,
        });
        noteServerReachable(profile.account.serverUrl);
        const ceiling = latest.Policy?.MaxParentalRating;
        if (
          latest.Id !== profile.user.Id ||
          ceiling == null ||
          latest.Policy?.IsDisabled
        ) {
          throw new Error("Sign this profile in again.");
        }
        profile.user = { ...latest, Id: profile.user.Id };
        profile.account.ceiling = ceiling;
        profile.preparedAt = Date.now();
        unchangedProfileCredentials.delete(profile);
      }
      check();
      if (!unchangedProfileCredentials.has(profile)) {
        await savePhoneProfile(profile);
      }
      check();
      lockProfile(profile);
      if (parent) lockProfile(parent);
      publishPhoneProfile(profile, keepCache);
    },
    [publishPhoneProfile],
  );

  const openProfileChooser = useCallback(() => {
    void clearSessionState();
    if (appRouter.canDismiss()) appRouter.dismissAll();
    appRouter.replace("/login");
  }, [clearSessionState]);

  const admitPhoneSignIn = useCallback(
    async (
      serverUrl: string,
      accessToken: string,
      user: UserDto,
      isCurrent: () => boolean = () => true,
    ) => {
      if (!jellyfin || !user.Id) throw new Error("Sign this profile in again.");
      const profileApi = createApiWithCustomHeaders(
        jellyfin,
        serverUrl,
        accessToken,
      );
      const saved = profilesFor(serverUrl).find(
        (profile) => profile.userId === user.Id,
      );
      const profile = await preparePhoneProfile(
        profileApi,
        {
          ...saved,
          serverUrl,
          userId: user.Id,
          username:
            saved?.ceiling != null ? saved.username : (user.Name ?? "Profile"),
          securityType: "none",
          savedAt: saved?.savedAt ?? Date.now(),
        },
        true,
        user,
      );
      noteServerReachable(serverUrl);
      if (!isCurrent()) return;
      if (
        profile.pinLength ||
        needsFirstAvatar(profile.user) ||
        (profile.account.ceiling === null && isKidProtected()) ||
        (profile.account.ceiling != null &&
          (requiresParent(profile.account.ceiling) ||
            profilesFor().some(
              (account) =>
                account.userId !== profile.user.Id && account.ceiling == null,
            )))
      ) {
        store.set(pendingPhoneProfileAtom, profile);
      } else {
        await enterPhoneProfile(profile, isCurrent);
      }
    },
    [jellyfin, enterPhoneProfile],
  );

  const addPhoneKid = useCallback(
    async (
      parent: PreparedProfile,
      kid: KidSignIn,
      isCurrent: () => boolean,
    ) => {
      if (
        !jellyfin ||
        !kid.user.Id ||
        !isPhoneKid(kid.user) ||
        !grantIsCurrent(parent)
      ) {
        throw new Error("A grown-up needs to unlock this profile.");
      }
      const serverUrl = parent.account.serverUrl;
      const profile = await preparePhoneProfile(
        createApiWithCustomHeaders(jellyfin, serverUrl, kid.accessToken),
        {
          serverUrl,
          userId: kid.user.Id,
          username: kid.displayName ?? kid.user.Name ?? "Kid profile",
          securityType: "none",
          savedAt: Date.now(),
        },
      );
      if (profile.account.ceiling == null || !grantIsCurrent(parent)) {
        throw new Error("A grown-up needs to unlock this profile.");
      }
      await enterPhoneProfile(
        profile,
        () => isCurrent() && grantIsCurrent(parent),
        parent,
      );
    },
    [jellyfin, enterPhoneProfile],
  );

  const cancelPendingProfile = useCallback(() => {
    const pending = store.get(pendingPhoneProfileAtom);
    if (pending) {
      lockProfile(pending);
      // A new Quick Connect token may replace the already saved session for
      // the same device. Keep that account available for a later sign-in.
      store.set(pendingPhoneProfileAtom, null);
      if (
        !profilesFor(pending.account.serverUrl).some(
          (p) => p.userId === pending.user.Id,
        )
      ) {
        void pending.api.post("/Sessions/Logout", null).catch(() => {});
      }
    }
  }, []);

  useEffect(() => {
    if (!phoneProfilesEnabled) return;
    let wasBackgrounded = AppState.currentState === "background";
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") wasBackgrounded = true;
      if (state !== "active" || !wasBackgrounded) return;
      wasBackgrounded = false;
      if (
        store.get(userAtom)?.Id &&
        profilesFor(getServerUrlFromStorage()).length > 1
      ) {
        openProfileChooser();
      }
    });
    return () => subscription.remove();
  }, [openProfileChooser]);

  const headers = useMemo(() => {
    if (!deviceId) return {};
    return {
      authorization: `MediaBrowser Client="${JELLYFIN_CLIENT_NAME}", Device=${
        Platform.OS === "android" ? "Android" : "iOS"
      }, DeviceId="${deviceId}", Version="${APP_VERSION}"`,
    };
  }, [deviceId]);

  const initiateQuickConnect = useCallback(async () => {
    if (!api || !deviceId) return;
    try {
      const response = await api.axiosInstance.post(
        `${api.basePath}/QuickConnect/Initiate`,
        null,
        {
          headers,
        },
      );
      if (response?.status === 200) {
        quickConnectSecret.current = response.data.Secret;
        setSecret(response?.data?.Secret);
        setIsPolling(true);
        return response.data?.Code;
      }
      throw new Error("Failed to initiate quick connect");
    } catch (error) {
      console.error(error);
      throw error;
    }
  }, [api, deviceId, headers]);

  const stopQuickConnectPolling = useCallback(() => {
    quickConnectSecret.current = null;
    setIsPolling(false);
    setSecret(null);
  }, []);

  const pollQuickConnect = useCallback(async () => {
    const activeSecret = quickConnectSecret.current ?? secret;
    if (
      !api ||
      !activeSecret ||
      !jellyfin ||
      exchangingSecret.current === activeSecret
    )
      return;

    try {
      const response = await api.axiosInstance.get(
        `${api.basePath}/QuickConnect/Connect?Secret=${activeSecret}`,
      );

      if (response.status === 200) {
        if (
          response.data.Authenticated &&
          quickConnectSecret.current === activeSecret &&
          exchangingSecret.current !== activeSecret
        ) {
          exchangingSecret.current = activeSecret;
          setIsPolling(false);

          const authResponse = await api.axiosInstance.post(
            `${api.basePath}/Users/AuthenticateWithQuickConnect`,
            {
              secret: activeSecret,
            },
            {
              headers,
            },
          );

          const { AccessToken, User } = authResponse.data;
          if (quickConnectSecret.current !== activeSecret) return false;
          if (phoneProfilesEnabled) {
            await admitPhoneSignIn(
              api.basePath,
              AccessToken,
              User,
              () => quickConnectSecret.current === activeSecret,
            );
            return true;
          }
          activateSessionScope(api.basePath, User?.Id, null, false);
          noteServerReachable(api.basePath);
          setUser(User);
          setApi(
            createApiWithCustomHeaders(jellyfin, api.basePath, AccessToken),
          );
          confirmRequestPolicy(api.basePath, AccessToken, User);
          storage.set("token", AccessToken);
          storage.set("user", JSON.stringify(User));
          return true;
        }
      }
      return false;
    } catch (error) {
      if (error instanceof AxiosError) {
        if (error.response?.status === 400 || error.response?.status === 404) {
          setIsPolling(false);
          setSecret(null);
          if (error.response?.status === 400) {
            throw new Error("The code has expired. Please try again.");
          }
          return false;
        }
      }
      if (phoneProfilesEnabled) {
        setIsPolling(false);
        toast.error(
          error instanceof AxiosError
            ? "Could not sign in. Try again."
            : error instanceof Error
              ? error.message
              : "Could not sign in. Try again.",
        );
        return false;
      }
      console.error("Error polling Quick Connect:", error);
      throw error;
    } finally {
      if (exchangingSecret.current === activeSecret)
        exchangingSecret.current = null;
    }
  }, [api, secret, headers, jellyfin, admitPhoneSignIn, activateSessionScope]);

  const pollQuickConnectNow = useCallback(
    () => pollQuickConnect(),
    [pollQuickConnect],
  );

  useEffect(() => {
    store.set(apiAtom, api);
  }, [api]);

  useInterval(pollQuickConnect, isPolling ? 1000 : null);

  const discoverServers = async (url: string): Promise<Server[]> => {
    const servers =
      await jellyfin?.discovery.getRecommendedServerCandidates(url);
    return servers?.map((server) => ({ address: server.address })) || [];
  };

  const setServerMutation = useMutation({
    mutationFn: async (server: Server) => {
      clearTVDiscoverySafely();
      const apiInstance =
        jellyfin && createApiWithCustomHeaders(jellyfin, server.address);

      if (!apiInstance?.basePath) throw new Error("Failed to connect");

      setApi(apiInstance);
      storage.set("serverUrl", server.address);
    },
    onSuccess: async (_, server) => {
      // Add server to the list (will update existing or add new)
      addServerToList(server.address);
    },
    onError: (error) => {
      console.error("Failed to set server:", error);
    },
  });

  const removeServerMutation = useMutation({
    mutationFn: async () => {
      clearTVDiscoverySafely();
      storage.remove("serverUrl");
      setApi(null);
    },
    onError: (error) => {
      console.error("Failed to remove server:", error);
    },
  });

  // Persist the CURRENT session to secure storage — used by the post-login
  // save-account modal (the protection picker shows AFTER a successful
  // login, for both the password and Quick Connect flows).
  const saveCurrentAccount = useCallback(
    async (options?: {
      securityType?: AccountSecurityType;
      pinCode?: string;
      serverName?: string;
    }) => {
      const token = storage.getString("token");
      if (!api?.basePath || !user?.Id || !user.Name || !token) return;
      const securityType = options?.securityType || "none";
      let pinHash: string | undefined;
      if (securityType === "pin") {
        // Never persist a "pin" credential without its hash — it would be
        // impossible to unlock.
        if (!options?.pinCode) throw new Error("PIN code is required");
        pinHash = await hashPIN(options.pinCode);
      }
      await saveAccountCredential({
        serverUrl: api.basePath,
        serverName: options?.serverName || "",
        token,
        userId: user.Id,
        username: user.Name,
        savedAt: Date.now(),
        securityType,
        pinHash,
        primaryImageTag: user.PrimaryImageTag ?? undefined,
      });
    },
    [api?.basePath, user],
  );

  const loginMutation = useMutation({
    mutationFn: async ({
      username,
      password,
      serverName,
      options,
    }: {
      username: string;
      password: string;
      serverName?: string;
      options?: LoginOptions;
    }) => {
      if (!api || !jellyfin) throw new Error("API not initialized");

      try {
        const auth = await api.authenticateUserByName(username, password);

        if (auth.data.AccessToken && auth.data.User) {
          if (phoneProfilesEnabled) {
            await admitPhoneSignIn(
              api.basePath,
              auth.data.AccessToken,
              auth.data.User,
            );
            return;
          }
          activateSessionScope(api.basePath, auth.data.User.Id, null, false);
          noteServerReachable(api.basePath);
          setUser(auth.data.User);
          storage.set("user", JSON.stringify(auth.data.User));
          setApi(
            createApiWithCustomHeaders(
              jellyfin,
              api.basePath,
              auth.data?.AccessToken,
            ),
          );
          confirmRequestPolicy(
            api.basePath,
            auth.data.AccessToken,
            auth.data.User,
          );
          storage.set("token", auth.data?.AccessToken);

          // Save credentials to secure storage if requested
          if (api.basePath && options?.saveAccount) {
            const securityType = options.securityType || "none";
            let pinHash: string | undefined;

            if (securityType === "pin" && options.pinCode) {
              pinHash = await hashPIN(options.pinCode);
            }
            if (securityType === "pin" && !pinHash) {
              // Never persist a "pin" credential without its hash — it would be
              // impossible to unlock. Skip the save rather than failing a login
              // that already succeeded, and tell the user it didn't happen.
              writeErrorLog("Account save skipped: PIN required but missing");
              toast.error(t("save_account.not_saved"));
            } else {
              await saveAccountCredential({
                serverUrl: api.basePath,
                serverName: serverName || "",
                token: auth.data.AccessToken,
                userId: auth.data.User.Id || "",
                username,
                savedAt: Date.now(),
                securityType,
                pinHash,
                primaryImageTag: auth.data.User.PrimaryImageTag ?? undefined,
              });
            }
          }

          const recentPluginSettings = await refreshStreamyfinPluginSettings();
          const pluginSeerrUrl =
            recentPluginSettings?.jellyseerrServerUrl?.value;
          if (pluginSeerrUrl && !Platform.isTV) {
            // Phones (plan 5.3 rules 1 and 8): never for a kid profile, checked
            // against this login's user; one sign-in at a time; saved only if
            // the same person is still signed in when it answers.
            if (isConfirmedAdult(auth.data.User.Id, auth.data.User)) {
              passwordSignIn({
                url: pluginSeerrUrl,
                username,
                password,
                testFirst: true,
                viewer: {
                  basePath: api.basePath,
                  accessToken: auth.data.AccessToken,
                  jellyfinUserId: auth.data.User.Id ?? null,
                },
              }).catch((e) =>
                writeErrorLog(
                  `Request server sign-in at login failed: ${e?.message ?? e}`,
                ),
              );
            }
          } else if (pluginSeerrUrl) {
            const jellyseerrApi = new JellyseerrApi(
              pluginSeerrUrl,
              getIntegrationHeaders("jellyseerr"),
            );
            await jellyseerrApi.test().then((result) => {
              if (result.isValid && result.requiresPass) {
                jellyseerrApi.login(username, password).then((loggedInUser) => {
                  if (loggedInUser) storeJellyseerrUser(loggedInUser);
                });
              }
            });
          }
        }
      } catch (error) {
        if (axios.isAxiosError(error)) {
          switch (error.response?.status) {
            case 401:
              throw new Error(t("login.invalid_username_or_password"));
            case 403:
              throw new Error(
                t("login.user_does_not_have_permission_to_log_in"),
              );
            case 408:
              throw new Error(
                t("login.server_is_taking_too_long_to_respond_try_again_later"),
              );
            case 429:
              throw new Error(
                t("login.server_received_too_many_requests_try_again_later"),
              );
            case 500:
              throw new Error(t("login.there_is_a_server_error"));
            default:
              throw new Error(
                t(
                  "login.an_unexpected_error_occurred_did_you_enter_the_correct_url",
                ),
              );
          }
        }
        throw error;
      }
    },
    onError: (error) => {
      console.error("Login failed:", error);
    },
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      if (isPhoneKid(store.get(userAtom))) return;
      const currentApi = store.get(apiAtom);
      const currentUser = store.get(userAtom);
      const outgoingScope = offlineCacheScope(
        currentApi?.basePath,
        currentUser?.Id,
        phoneProfilesEnabled
          ? (currentUser?.Policy?.MaxParentalRating ?? null)
          : null,
      );
      // Fire-and-forget: don't block logout on server cleanup
      currentApi
        ?.delete(`/Streamyfin/device/${deviceId}`)
        .then((_r) => writeInfoLog("Deleted expo push token for device"))
        .catch((_e) =>
          writeErrorLog("Failed to delete expo push token for device"),
        );

      // WeaselPlex: a refused Seerr connect is forgotten on sign-out, so the
      // next sign-in tries straight away.
      if (currentUser?.Id) {
        clearWeaselSeerrRefusal(currentUser.Id);
        clearUserViewsSnapshot(currentApi?.basePath, currentUser.Id);
      }
      // Request notifications (plan 5.10 step 2): removed with the outgoing
      // media token before it is discarded; bounded, so sign-out never hangs.
      const generation = sessionGeneration.current;
      await unregisterBeforeSignOut(currentApi?.accessToken);
      if (generation === sessionGeneration.current) {
        await clearSessionState({
          wipeScope: outgoingScope,
          wipeLegacy: true,
        });
      }
    },
    onError: (error) => {
      console.error("Logout failed:", error);
    },
  });

  const loginWithSavedCredentialMutation = useMutation({
    mutationFn: async ({
      serverUrl,
      userId,
    }: {
      serverUrl: string;
      userId: string;
    }) => {
      if (!jellyfin) throw new Error("Jellyfin not initialized");
      if (phoneProfilesEnabled) {
        const account = profilesFor(serverUrl).find(
          (profile) => profile.userId === userId,
        );
        if (!account) throw new Error("Sign this profile in again.");
        const profile = await prepareSavedProfile(account);
        store.set(pendingPhoneProfileAtom, profile);
        return;
      }

      const credential = await getAccountCredential(serverUrl, userId);
      if (!credential) {
        throw new Error("No saved credential found");
      }

      // Create API instance with saved token
      const apiInstance = createApiWithCustomHeaders(
        jellyfin,
        serverUrl,
        credential.token,
      );
      if (!apiInstance) {
        throw new Error("Failed to create API instance");
      }

      // Validate token by fetching current user
      try {
        const response = await getUserApi(apiInstance).getCurrentUser();
        noteServerReachable(apiInstance.basePath);

        // Switch cache scope cleanly to prevent data from previous account lingering
        activateSessionScope(serverUrl, response.data.Id, null, false);

        // Token is valid, update state
        setApi(apiInstance);
        setUser(response.data);
        confirmRequestPolicy(
          apiInstance.basePath,
          credential.token,
          response.data,
        );
        storage.set("serverUrl", serverUrl);
        storage.set("token", credential.token);
        storage.set("user", JSON.stringify(response.data));

        // Update account info (in case user changed their avatar)
        if (response.data.PrimaryImageTag !== credential.primaryImageTag) {
          addAccountToServer(serverUrl, credential.serverName, {
            userId: credential.userId,
            username: credential.username,
            securityType: credential.securityType,
            savedAt: credential.savedAt,
            primaryImageTag: response.data.PrimaryImageTag ?? undefined,
          });
        }

        // Refresh plugin settings
        await refreshStreamyfinPluginSettings();
      } catch (error) {
        // Check for axios error
        if (axios.isAxiosError(error)) {
          // Token is invalid/expired - remove it
          if (
            error.response?.status === 401 ||
            error.response?.status === 403
          ) {
            await deleteAccountCredential(serverUrl, userId);
            throw new Error(t("server.session_expired"));
          }

          // Network error - server not reachable (no response means server didn't respond)
          if (!error.response) {
            throw new Error(t("home.server_unreachable"));
          }
        }

        // Check for network error by message pattern (fallback detection)
        if (
          error instanceof Error &&
          (error.message.toLowerCase().includes("network") ||
            error.message.toLowerCase().includes("econnrefused") ||
            error.message.toLowerCase().includes("timeout"))
        ) {
          throw new Error(t("home.server_unreachable"));
        }

        throw error;
      }
    },
    onError: (error) => {
      // Expected, handled case (e.g. revoked token → "Session Expired", or
      // server unreachable): the UI surfaces the message, so warn, don't error.
      console.warn("Quick login failed:", error);
    },
  });

  const loginWithPasswordMutation = useMutation({
    mutationFn: async ({
      serverUrl,
      username,
      password,
    }: {
      serverUrl: string;
      username: string;
      password: string;
    }) => {
      if (!jellyfin) throw new Error("Jellyfin not initialized");

      // Create API instance for the server
      const apiInstance = createApiWithCustomHeaders(jellyfin, serverUrl);
      if (!apiInstance) {
        throw new Error("Failed to create API instance");
      }

      // Authenticate with password
      const auth = await apiInstance.authenticateUserByName(username, password);

      if (auth.data.AccessToken && auth.data.User) {
        if (phoneProfilesEnabled) {
          await admitPhoneSignIn(
            serverUrl,
            auth.data.AccessToken,
            auth.data.User,
          );
          return;
        }
        // Switch cache scope cleanly to prevent data from previous account lingering
        activateSessionScope(serverUrl, auth.data.User.Id, null, false);
        noteServerReachable(serverUrl);

        setUser(auth.data.User);
        storage.set("user", JSON.stringify(auth.data.User));
        const signedInApi = createApiWithCustomHeaders(
          jellyfin,
          serverUrl,
          auth.data.AccessToken,
        );
        setApi(signedInApi);
        confirmRequestPolicy(
          signedInApi?.basePath ?? serverUrl,
          auth.data.AccessToken,
          auth.data.User,
        );
        storage.set("serverUrl", serverUrl);
        storage.set("token", auth.data.AccessToken);

        // Update the saved credential with new token and image tag
        await updateAccountToken(
          serverUrl,
          auth.data.User.Id || "",
          auth.data.AccessToken,
          auth.data.User.PrimaryImageTag ?? undefined,
        );

        // Refresh plugin settings
        await refreshStreamyfinPluginSettings();
      }
    },
    onError: (error) => {
      console.error("Password login failed:", error);
      throw error;
    },
  });

  const removeSavedCredentialMutation = useMutation({
    mutationFn: async ({
      serverUrl,
      userId,
    }: {
      serverUrl: string;
      userId: string;
    }) => {
      const existing = profilesFor(serverUrl).find((p) => p.userId === userId);
      const persister = offlinePersisterRef.current;
      const adultScope = offlineCacheScope(serverUrl, userId);
      if (persister && adultScope) persister.removeScope(adultScope);
      if (persister && existing?.ceiling != null) {
        const kidScope = offlineCacheScope(serverUrl, userId, existing.ceiling);
        if (kidScope) persister.removeScope(kidScope);
      }
      persister?.removeScope(null);
      storage.remove(OFFLINE_CACHE_KEY);
      clearUserViewsSnapshot(serverUrl, userId);
      await deleteAccountCredential(serverUrl, userId);
      if (phoneProfilesEnabled) await forgetProfileBiometric(serverUrl, userId);
    },
    onError: (error) => {
      console.error("Failed to remove saved credential:", error);
    },
  });

  const switchServerUrl = useCallback(
    (newUrl: string) => {
      if (!jellyfin || !api?.accessToken) return;
      // Every Wi-Fi change re-evaluates the URL, and most evaluations land on
      // the URL already in use (leaving home Wi-Fi keeps the remote URL,
      // losing the network entirely does too). A new api object for the same
      // URL is not free: everything keyed on `api` refetches, and the player
      // refetched its item mid-playback, failed while offline and replaced the
      // video with its error screen.
      if (sameServerUrl(api.basePath, newUrl)) return;

      clearTVDiscoverySafely();
      const newApi = createApiWithCustomHeaders(
        jellyfin,
        newUrl,
        api.accessToken,
        undefined,
        isPhoneKid(user)
          ? (user?.Policy?.MaxParentalRating ?? undefined)
          : undefined,
      );
      setApi(newApi);
      // Note: We don't update storage.set("serverUrl") here
      // because we want to keep the original remote URL as the "primary" URL
    },
    [jellyfin, api, user],
  );

  const [loaded, setLoaded] = useState(() =>
    Boolean(optimisticAdultBoot && initialApi && initialUser),
  );

  // For optimistic single-unlocked-adult cold boot, launch live validation in
  // useLayoutEffect (before child passive effects like RequestPolicyRunner) and
  // register it with registerPolicyRefresh so RequestPolicyRunner reuses the
  // exact same single RTT and stays strictly fail-closed on PIN/ceiling change.
  const optimisticValidationRef = useRef<Promise<PreparedProfile> | null>(null);
  useLayoutEffect(() => {
    if (
      !optimisticAdultBoot ||
      !initialApi ||
      !initialUser ||
      !jellyfin ||
      optimisticValidationRef.current
    ) {
      return;
    }
    const validation = prepareSavedProfileInternal(
      optimisticAdultBoot.account,
      { knownToken: optimisticAdultBoot.token, tokenInKeychain: false },
    );
    markServerValidationInFlight(optimisticAdultBoot.serverUrl, validation);
    optimisticValidationRef.current = validation;
    const key = policySessionKey(
      initialApi.basePath,
      optimisticAdultBoot.token,
      optimisticAdultBoot.user.Id,
    );
    registerPolicyRefresh(
      key,
      validation.then((profile) => {
        if (
          profile.pinLength > 0 ||
          profile.account.ceiling !== null ||
          isKidProtected() ||
          profile.user.Policy?.IsDisabled
        ) {
          throw new Error("Profile policy requires re-verification");
        }
        return profile.user;
      }),
    );
  }, [jellyfin, prepareSavedProfileInternal]);

  useEffect(() => {
    const initializeJellyfin = async () => {
      if (!jellyfin) return;

      try {
        // Run migration to multi-account format (once)
        await migrateToMultiAccount();

        const token = getTokenFromStorage();
        const serverUrl = getServerUrlFromStorage();
        const storedUser = getUserFromStorage();

        if (phoneProfilesEnabled) {
          // Fast-boot path: optimistic single unlocked adult already painted
          // Home on frame 1 from scoped MMKV cache while validating live in
          // background. Fail-closed on 401/403, PIN addition, or ceiling change.
          if (
            optimisticAdultBoot &&
            initialApi &&
            initialUser &&
            optimisticValidationRef.current
          ) {
            const generation = sessionGeneration.current;
            const boot = optimisticAdultBoot;
            const isSameBootSession = () =>
              generation === sessionGeneration.current &&
              getTokenFromStorage() === boot.token &&
              sameServerUrl(getServerUrlFromStorage(), boot.serverUrl);
            try {
              const profile = await optimisticValidationRef.current;
              if (!isSameBootSession()) return;

              if (
                profile.pinLength > 0 ||
                profile.account.ceiling !== null ||
                isKidProtected() ||
                profile.user.Policy?.IsDisabled
              ) {
                const wipeScope =
                  profile.account.ceiling !== null
                    ? offlineCacheScope(boot.serverUrl, boot.user.Id)
                    : null;
                await clearSessionState({ wipeScope });
                if (!profile.user.Policy?.IsDisabled) {
                  store.set(pendingPhoneProfileAtom, profile);
                }
                return;
              }

              const metadataUnchanged =
                boot.account.username === profile.account.username &&
                boot.account.ceiling === profile.account.ceiling &&
                boot.account.hasAccountPin === profile.account.hasAccountPin &&
                boot.account.primaryImageTag ===
                  profile.account.primaryImageTag &&
                boot.account.securityType === "none";

              if (metadataUnchanged) {
                // Skip blocking Keystore decrypt/write during cold boot; verify
                // the Keystore token matches asynchronously after interactions.
                unchangedProfileCredentials.add(profile);
              }

              await enterPhoneProfile(
                profile,
                isSameBootSession,
                undefined,
                true,
              );

              if (metadataUnchanged) {
                InteractionManager.runAfterInteractions(() => {
                  if (!isSameBootSession()) return;
                  void getAccountCredential(boot.serverUrl, boot.user.Id)
                    .then((previousCredential) => {
                      if (
                        !isSameBootSession() ||
                        previousCredential?.token === boot.token
                      ) {
                        return;
                      }
                      return savePhoneProfile(profile);
                    })
                    .catch(() => {});
                });
              }
            } catch (error) {
              if (!isSameBootSession()) return;
              // Keep optimistic single-adult session open on pure network
              // offline errors; fail-closed on 401/403 or any server rejection.
              if (!(axios.isAxiosError(error) && !error.response)) {
                await clearSessionState({
                  wipeScope: offlineCacheScope(boot.serverUrl, boot.user.Id),
                  wipeLegacy: true,
                });
              }
            }
            return;
          }

          if (serverUrl && token && storedUser?.Id) {
            const account = profilesFor(serverUrl).find(
              (profile) => profile.userId === storedUser.Id,
            );
            const ceiling = storedUser.Policy?.MaxParentalRating;
            if (ceiling != null && !isKidProtected()) recordCeiling(ceiling);
            // Older Quick Connect kept the active token in MMKV even when
            // the same profile already had a different token in SecureStore.
            // Preserve the active credential when migrating to the chooser.
            const previousCredential = account
              ? await getAccountCredential(serverUrl, account.userId)
              : null;
            if (previousCredential?.token !== token) {
              await saveAccountCredential({
                ...account,
                serverUrl,
                serverName: "",
                userId: storedUser.Id,
                username: account?.username ?? storedUser.Name ?? "Profile",
                token,
                securityType: "none",
                savedAt: account?.savedAt ?? Date.now(),
                ceiling: storedUser.Policy
                  ? (ceiling ?? null)
                  : account?.ceiling,
                primaryImageTag:
                  storedUser.PrimaryImageTag ?? account?.primaryImageTag,
              });
            }
            const saved = profilesFor(serverUrl);
            if (saved.length > 1) {
              await clearSessionState();
              return;
            }
            if (saved[0]) {
              try {
                // Reuse the already-read Keychain token for the active user to
                // avoid a duplicate Keychain IPC round-trip.
                const hasCachedToken = saved[0].userId === storedUser.Id;
                const profile = await prepareSavedProfileInternal(saved[0], {
                  knownToken: hasCachedToken ? token : undefined,
                  tokenInKeychain: hasCachedToken,
                });
                if (
                  profile.pinLength ||
                  (isKidProtected() && profile.account.ceiling === null) ||
                  (profile.account.ceiling != null &&
                    requiresParent(profile.account.ceiling))
                ) {
                  await clearSessionState();
                  store.set(pendingPhoneProfileAtom, profile);
                } else {
                  await enterPhoneProfile(
                    profile,
                    () => true,
                    undefined,
                    false,
                  );
                }
              } catch (error) {
                // Preserve an already open, unprotected single-adult
                // session for offline browsing. Profile selection stays online.
                if (
                  axios.isAxiosError(error) &&
                  !error.response &&
                  storedUser.Policy &&
                  ceiling == null &&
                  account?.hasAccountPin === false &&
                  !isKidProtected()
                ) {
                  activateSessionScope(serverUrl, storedUser.Id, null, false);
                  setApi(
                    createApiWithCustomHeaders(jellyfin, serverUrl, token),
                  );
                  setUser(storedUser);
                } else {
                  await clearSessionState();
                }
              }
            }
          }
          return;
        }

        if (serverUrl && token) {
          const apiInstance = createApiWithCustomHeaders(
            jellyfin,
            serverUrl,
            token,
            store.get(apiAtom),
          );
          if (store.get(apiAtom) !== apiInstance) setApi(apiInstance);

          if (storedUser?.Id) {
            setUser(storedUser);
          }

          // Validate the token and refresh user data in the background. Do NOT
          // await this: the Jellyfin SDK axios instance has no timeout, so when
          // offline this call hangs for the full OS TCP timeout (75-120s) and
          // blocks splash dismissal. The cached storedUser (set above) is enough
          // to render; on success we just refresh it.
          const userRefresh = getUserApi(apiInstance).getCurrentUser();
          markServerValidationInFlight(apiInstance.basePath, userRefresh);
          // The request access check (plan 5.3 rule 8) waits for this same
          // answer instead of asking again.
          registerPolicyRefresh(
            policySessionKey(apiInstance.basePath, token, storedUser?.Id),
            userRefresh.then((r) => r.data),
          );
          userRefresh
            .then(async (response) => {
              // The response can resolve long after startup (no axios timeout).
              // If the session changed meanwhile (logout, account switch), drop
              // it instead of repopulating a stale user / re-saving credentials.
              if (
                getTokenFromStorage() !== token ||
                !sameServerUrl(getServerUrlFromStorage(), serverUrl)
              )
                return;
              noteServerReachable(apiInstance.basePath);
              setUserIfChanged(response.data);
              // The confirmed policy decides request access, and is saved as
              // the next start's hint for the Requests tab (plan 5.3 rule 8).
              confirmRequestPolicy(apiInstance.basePath, token, response.data);

              // Migrate current session to secure storage if not already saved
              if (storedUser?.Id && storedUser?.Name) {
                const existingCredential = await getAccountCredential(
                  serverUrl,
                  storedUser.Id,
                );
                if (!existingCredential) {
                  await saveAccountCredential({
                    serverUrl,
                    serverName: "",
                    token,
                    userId: storedUser.Id,
                    username: storedUser.Name,
                    savedAt: Date.now(),
                    securityType: "none",
                    primaryImageTag: response.data.PrimaryImageTag ?? undefined,
                  });
                } else if (
                  response.data.PrimaryImageTag !==
                  existingCredential.primaryImageTag
                ) {
                  // Update image tag if it has changed
                  addAccountToServer(serverUrl, existingCredential.serverName, {
                    userId: existingCredential.userId,
                    username: existingCredential.username,
                    securityType: existingCredential.securityType,
                    savedAt: existingCredential.savedAt,
                    primaryImageTag: response.data.PrimaryImageTag ?? undefined,
                  });
                }
              }
            })
            .catch((e) => {
              // Expected, handled case (offline, or a token the server rejects —
              // the UI prompts re-login): warn, don't error. Log only
              // status/message — never the raw error (axios errors carry the
              // request config incl. the Authorization header / token).
              console.warn(
                "Background user validation failed:",
                e?.response?.status ?? e?.message ?? "unknown error",
              );
            });
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoaded(true);
      }
    };

    initializeJellyfin();
  }, [jellyfin]);

  const latestActionsRef = useRef<JellyfinContextValue>(null!);
  latestActionsRef.current = {
    discoverServers,
    setServer: (server) => setServerMutation.mutateAsync(server),
    removeServer: () => removeServerMutation.mutateAsync(),
    login: (username, password, serverName, options) =>
      loginMutation.mutateAsync({ username, password, serverName, options }),
    saveCurrentAccount,
    logout: () => logoutMutation.mutateAsync(),
    initiateQuickConnect,
    stopQuickConnectPolling,
    pollQuickConnectNow,
    loginWithSavedCredential: (serverUrl, userId) =>
      loginWithSavedCredentialMutation.mutateAsync({ serverUrl, userId }),
    loginWithPassword: (serverUrl, username, password) =>
      loginWithPasswordMutation.mutateAsync({ serverUrl, username, password }),
    removeSavedCredential: (serverUrl, userId) =>
      removeSavedCredentialMutation.mutateAsync({ serverUrl, userId }),
    switchServerUrl,
    openProfileChooser,
    prepareSavedProfile,
    enterPhoneProfile,
    addPhoneKid,
    cancelPendingProfile,
  };

  // Permanently stable context object so session/state updates in
  // JellyfinProvider never cascade re-renders to context consumers.
  const contextValue = useMemo<JellyfinContextValue>(
    () => ({
      discoverServers: (...args) =>
        latestActionsRef.current.discoverServers(...args),
      setServer: (...args) => latestActionsRef.current.setServer(...args),
      removeServer: () => latestActionsRef.current.removeServer(),
      login: (...args) => latestActionsRef.current.login(...args),
      saveCurrentAccount: (...args) =>
        latestActionsRef.current.saveCurrentAccount(...args),
      logout: () => latestActionsRef.current.logout(),
      initiateQuickConnect: () =>
        latestActionsRef.current.initiateQuickConnect(),
      stopQuickConnectPolling: () =>
        latestActionsRef.current.stopQuickConnectPolling(),
      pollQuickConnectNow: () => latestActionsRef.current.pollQuickConnectNow(),
      loginWithSavedCredential: (...args) =>
        latestActionsRef.current.loginWithSavedCredential(...args),
      loginWithPassword: (...args) =>
        latestActionsRef.current.loginWithPassword(...args),
      removeSavedCredential: (...args) =>
        latestActionsRef.current.removeSavedCredential(...args),
      switchServerUrl: (...args) =>
        latestActionsRef.current.switchServerUrl(...args),
      openProfileChooser: () => latestActionsRef.current.openProfileChooser(),
      prepareSavedProfile: (...args) =>
        latestActionsRef.current.prepareSavedProfile(...args),
      enterPhoneProfile: (...args) =>
        latestActionsRef.current.enterPhoneProfile(...args),
      addPhoneKid: (...args) => latestActionsRef.current.addPhoneKid(...args),
      cancelPendingProfile: () =>
        latestActionsRef.current.cancelPendingProfile(),
    }),
    [],
  );

  useEffect(() => {
    if (loaded) {
      try {
        SplashScreen.hide();
      } catch {
        void SplashScreen.hideAsync();
      }
    }
  }, [loaded]);

  return (
    <JellyfinContext.Provider value={contextValue}>
      <ProtectedRouteGuard loaded={loaded} />
      <PluginSettingsRefresher
        refreshStreamyfinPluginSettings={refreshStreamyfinPluginSettings}
      />
      {children}
    </JellyfinContext.Provider>
  );
};

export const useJellyfin = (): JellyfinContextValue => {
  const context = useContext(JellyfinContext);
  if (!context)
    throw new Error("useJellyfin must be used within a JellyfinProvider");
  return context;
};

/**
 * Isolated leaf for `useSegments()` route protection so ordinary push/pop/tab
 * navigations never re-render `JellyfinProvider` at the app root. Also syncs
 * `isPlayerRouteAtom` so `ChristmasSnowfall` never needs `useSegments()`.
 */
function ProtectedRouteGuard({ loaded }: { loaded: boolean }) {
  const user = useAtomValue(userAtom);
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    const onPlayer = (segments as string[]).includes("player");
    if (store.get(isPlayerRouteAtom) !== onPlayer) {
      store.set(isPlayerRouteAtom, onPlayer);
    }
  }, [segments]);

  useEffect(() => {
    if (loaded === false) return;

    const inAuthGroup = segments.length > 1 && segments[0] === "(auth)";
    const isTopShelfLaunchRoute = segments[0] === "topshelf";

    if (!user?.Id && inAuthGroup) {
      router.replace("/login");
    } else if (
      user?.Id &&
      ((!inAuthGroup && !isTopShelfLaunchRoute) ||
        (isPhoneKid(user) && isAdultOnlyRoute(segments)))
    ) {
      router.replace("/(auth)/(tabs)/(home)/");
    }
  }, [user, segments, loaded, router]);

  return null;
}

/**
 * Isolated leaf that defers Streamyfin plugin config fetches behind
 * `startupReadySessionAtom` (with a 6s fallback on phones) and enforces a
 * 10-minute foreground cooldown so plugin config never races Home Wave-1.
 */
function PluginSettingsRefresher({
  refreshStreamyfinPluginSettings,
}: {
  refreshStreamyfinPluginSettings: () => Promise<unknown>;
}) {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const startupReady = useAtomValue(startupReadySessionAtom);
  const sessionKey = startupSessionKey(api?.basePath, user?.Id);
  const lastRefreshRef = useRef<{ session: string; at: number }>({
    session: "",
    at: 0,
  });

  const triggerRefresh = useCallback(
    (key: string, force: boolean) => {
      const now = Date.now();
      if (
        !force &&
        lastRefreshRef.current.session === key &&
        now - lastRefreshRef.current.at < PLUGIN_FOREGROUND_COOLDOWN_MS
      ) {
        return;
      }
      lastRefreshRef.current = { session: key, at: now };
      void refreshStreamyfinPluginSettings();
    },
    [refreshStreamyfinPluginSettings],
  );

  // Initial per-session fetch: immediate on TV, gated behind startupReady (or
  // 6s fallback) on phones.
  useEffect(() => {
    if (!api?.accessToken || !sessionKey) {
      // Signed out: signing in again, even as the same person, reads them anew
      lastRefreshRef.current = { session: "", at: 0 };
      return;
    }
    if (lastRefreshRef.current.session === sessionKey) return;
    if (Platform.isTV || startupReady === sessionKey) {
      triggerRefresh(sessionKey, true);
      return;
    }
    const timer = setTimeout(() => {
      if (lastRefreshRef.current.session !== sessionKey) {
        triggerRefresh(sessionKey, true);
      }
    }, PLUGIN_STARTUP_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [api?.accessToken, sessionKey, startupReady, triggerRefresh]);

  // Foreground refresh with 10-minute cooldown.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      // Face ID or fingerprints can be turned on or off in the phone's settings
      if (nextAppState === "background") clearBiometricsCache();
      if (nextAppState !== "active") return;
      const currentApi = store.get(apiAtom);
      const currentUser = store.get(userAtom);
      const key = startupSessionKey(currentApi?.basePath, currentUser?.Id);
      if (!currentApi?.accessToken || !key) return;
      triggerRefresh(key, false);
    });
    return () => subscription.remove();
  }, [triggerRefresh]);

  return null;
}

export function getTokenFromStorage(): string | null {
  return storage.getString("token") || null;
}

export function getUserFromStorage(): UserDto | null {
  const userStr = storage.getString("user");
  if (userStr) {
    try {
      return JSON.parse(userStr) as UserDto;
    } catch (e) {
      console.error(e);
    }
  }
  return null;
}

export function getServerUrlFromStorage(): string | null {
  return storage.getString("serverUrl") || null;
}
