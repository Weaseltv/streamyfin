import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi, getTvShowsApi } from "@jellyfin/sdk/lib/utils/api";
import {
  onlineManager,
  type QueryClient,
  useQueryClient,
} from "@tanstack/react-query";
import axios from "axios";
import { useAtomValue, useStore } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  InteractionManager,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/Button";
import { Text } from "@/components/common/Text";
import { Login } from "@/components/login/Login";
import { NeonBoard } from "@/constants/Colors";
import { Freshness } from "@/constants/queryFreshness";
import {
  apiAtom,
  getServerUrlFromStorage,
  pendingPhoneProfileAtom,
  useJellyfin,
  userAtom,
} from "@/providers/JellyfinProvider";
import { effectiveSettingsAtom } from "@/utils/atoms/settings";
import { needsFirstAvatar } from "@/utils/avatars/avatarCatalog";
import { getKidHomeCollections } from "@/utils/jellyfin/kidContentGuard";
import { markNavStart, useNavTimingStage } from "@/utils/navTiming";
import {
  disableKidProtection,
  grantIsCurrent,
  isKidProtected,
  isPhoneKid,
  type KidSignIn,
  lockProfile,
  type PhoneProfile,
  type PreparedProfile,
  profilesFor,
  requiresParent,
  writePhonePin,
} from "@/utils/profiles/phoneProfiles";
import { userViewsQuery } from "@/utils/query/userViews";
import {
  addAccountToServer,
  getPreviousServers,
  type SavedServerAccount,
  savePreviousServers,
} from "@/utils/secureCredentials";
import { loadStreamingCollections } from "@/utils/streamingCollections";
import { loadStreamingOrder } from "@/utils/streamingOrder";
import { ProfileAvatar } from "./ProfileAvatar";
import { ProfilePin } from "./ProfilePin";

let cachedAddKidFlow: typeof import("./AddKidFlow").AddKidFlow | undefined;
function getAddKidFlow() {
  if (!cachedAddKidFlow) {
    cachedAddKidFlow = (
      require("./AddKidFlow") as typeof import("./AddKidFlow")
    ).AddKidFlow;
  }
  return cachedAddKidFlow;
}

let cachedProfilePicturePicker:
  | typeof import("./ProfilePicturePicker").ProfilePicturePicker
  | undefined;
function getProfilePicturePicker() {
  if (!cachedProfilePicturePicker) {
    cachedProfilePicturePicker = (
      require("./ProfilePicturePicker") as typeof import("./ProfilePicturePicker")
    ).ProfilePicturePicker;
  }
  return cachedProfilePicturePicker;
}

const PREPARED_TTL_MS = 30_000;
const KID_COLLECTION_DISCOVERY_MS = 3 * 60 * 1000;

function profileKey(account: Pick<PhoneProfile, "serverUrl" | "userId">) {
  return `${account.serverUrl}:${account.userId}`;
}

/**
 * Apply updated profile summaries from a mount pre-warm batch to MMKV
 * `previousServers` in ONE read/write instead of N separate writes.
 */
function batchUpdateSavedAccounts(updates: readonly PhoneProfile[]): void {
  if (updates.length === 0) return;
  const previousServers = getPreviousServers();
  const byServer = new Map<string, SavedServerAccount[]>();
  for (const update of updates) {
    const { serverUrl, ...summary } = update;
    const list = byServer.get(serverUrl) ?? [];
    list.push(summary);
    byServer.set(serverUrl, list);
  }

  let changed = false;
  const nextServers = previousServers.map((server) => {
    const serverUpdates = byServer.get(server.address);
    if (!serverUpdates) return server;
    byServer.delete(server.address);
    const updatedAccounts = [...server.accounts];
    for (const summary of serverUpdates) {
      const idx = updatedAccounts.findIndex((a) => a.userId === summary.userId);
      if (idx >= 0) {
        if (JSON.stringify(updatedAccounts[idx]) !== JSON.stringify(summary)) {
          updatedAccounts[idx] = summary;
          changed = true;
        }
      } else {
        updatedAccounts.push(summary);
        changed = true;
      }
    }
    return { ...server, accounts: updatedAccounts };
  });

  for (const [address, accounts] of byServer.entries()) {
    nextServers.push({ address, name: "", accounts });
    changed = true;
  }

  if (changed) {
    savePreviousServers(nextServers);
  }
}

/**
 * Overlap Home's Wave-1 fetches with the `/login -> /(auth)/(tabs)/(home)`
 * transition. Runs strictly AFTER `enterPhoneProfile` has verified PIN/parent
 * policy and published the authenticated `api` (with `installKidContentGuard`
 * for kids) and scoped MMKV cache.
 */
function prefetchHomeWave1(
  queryClient: QueryClient,
  store: ReturnType<typeof useStore>,
  expectedUserId: string,
): void {
  if (!onlineManager.isOnline()) return;
  const activeApi = store.get(apiAtom);
  const activeUser = store.get(userAtom);
  if (!activeApi || !activeUser?.Id || activeUser.Id !== expectedUserId) return;

  if (isPhoneKid(activeUser)) {
    const ceiling = activeUser.Policy?.MaxParentalRating;
    if (ceiling == null) return;
    const userId = activeUser.Id;
    void queryClient.prefetchQuery({
      queryKey: ["kidHome", "collections", activeApi.basePath, userId, ceiling],
      staleTime: KID_COLLECTION_DISCOVERY_MS,
      queryFn: async ({ signal }) => {
        const result = await getKidHomeCollections(activeApi, userId, signal);
        return [
          ...new Map(
            result.flatMap(({ Id, Name }) =>
              Id ? [[Id, { id: Id, name: Name }] as const] : [],
            ),
          ).values(),
        ];
      },
    });
    return;
  }

  const userId = activeUser.Id;
  void queryClient.prefetchQuery(userViewsQuery(activeApi, userId));
  void queryClient.prefetchQuery({
    queryKey: ["home", "streaming", activeApi.basePath, userId],
    queryFn: ({ signal }) =>
      loadStreamingCollections(
        activeApi,
        userId,
        signal,
        loadStreamingOrder(userId),
      ),
    staleTime: Freshness.catalog,
  });

  if (store.get(effectiveSettingsAtom).mergeNextUpAndContinueWatching) {
    void queryClient.prefetchInfiniteQuery({
      queryKey: ["home", "continueAndNextUp"],
      initialPageParam: 0,
      staleTime: Freshness.progression,
      queryFn: async ({ signal }) => {
        const [resumeResponse, nextUpResponse] = await Promise.all([
          getItemsApi(activeApi).getResumeItems(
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
          getTvShowsApi(activeApi).getNextUp(
            {
              userId,
              startIndex: 0,
              limit: 20,
              imageTypeLimit: 1,
              enableTotalRecordCount: false,
              enableImageTypes: ["Primary", "Backdrop", "Thumb"],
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
        const sorted = combined.sort((a, b) => {
          const dateA = a.UserData?.LastPlayedDate || a.DateCreated || "";
          const dateB = b.UserData?.LastPlayedDate || b.DateCreated || "";
          return new Date(dateB).getTime() - new Date(dateA).getTime();
        });
        const seen = new Set<string>();
        const deduped: BaseItemDto[] = [];
        for (const item of sorted) {
          if (!item.Id || seen.has(item.Id)) continue;
          seen.add(item.Id);
          deduped.push(item);
        }
        return deduped.slice(0, 10);
      },
    });
  }
}

type PinScreen = {
  kind: "pin";
  profile: PreparedProfile;
  mode: "verify" | "create" | "change";
  switchTargetUserId?: string;
  proceed: () => void | Promise<void>;
};

type Screen =
  | { kind: "chooser" }
  | { kind: "signIn" }
  | {
      kind: "parent";
      switchTargetUserId?: string;
      proceed: (parent: PreparedProfile) => void | Promise<void>;
    }
  | { kind: "pinless"; profile: PreparedProfile }
  | { kind: "expired"; account: PhoneProfile }
  | {
      kind: "setupAdults";
      parent: PreparedProfile;
      other: PhoneProfile;
      prepared?: PreparedProfile;
      proceed: (parent: PreparedProfile) => void | Promise<void>;
    }
  | { kind: "manage" }
  | { kind: "actions"; profile: PreparedProfile }
  | { kind: "addKid"; parent: PreparedProfile }
  | { kind: "picture"; profile: PreparedProfile; required?: boolean }
  | PinScreen;

export function ProfileChooser() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const {
    addPhoneKid,
    cancelPendingProfile,
    enterPhoneProfile,
    prepareSavedProfile,
    removeSavedCredential,
  } = useJellyfin();
  const queryClient = useQueryClient();
  const store = useStore();
  const pending = useAtomValue(pendingPhoneProfileAtom);
  const [profiles, setProfiles] = useState(() =>
    profilesFor(getServerUrlFromStorage()),
  );
  const [screen, setScreen] = useState<Screen>({ kind: "chooser" });
  const [busy, setBusy] = useState(false);
  const [tappedProfileKey, setTappedProfileKey] = useState<string | null>(null);
  const [prewarmSettled, setPrewarmSettled] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const working = useRef(false);
  const savedPictures = useRef(new WeakSet<PreparedProfile>());
  const currentScreen = useRef<Screen>(screen);
  currentScreen.current = screen;

  // Mount-scoped pre-warm cache (cleared on unmount, background, and restart()).
  const preparedMapRef = useRef<
    Map<string, { at: number; promise: Promise<PreparedProfile> }>
  >(new Map());

  const getOrPrepareProfile = useCallback(
    (
      account: PhoneProfile,
      options?: { force?: boolean },
    ): Promise<PreparedProfile> => {
      const key = profileKey(account);
      const existing = preparedMapRef.current.get(key);
      if (
        !options?.force &&
        existing &&
        Date.now() - existing.at < PREPARED_TTL_MS
      ) {
        return existing.promise;
      }
      const promise = prepareSavedProfile(account);
      const entry = { at: Date.now(), promise };
      preparedMapRef.current.set(key, entry);
      promise.then(
        (prepared) => {
          if (preparedMapRef.current.get(key) === entry) {
            entry.at = prepared.preparedAt || Date.now();
          }
        },
        () => {
          if (preparedMapRef.current.get(key) === entry) {
            preparedMapRef.current.delete(key);
          }
        },
      );
      return promise;
    },
    [prepareSavedProfile],
  );

  const refreshRows = () => setProfiles(profilesFor(getServerUrlFromStorage()));

  // Cancel late PIN/session work and drop pre-warm cache when leaving chooser.
  useEffect(
    () => () => {
      sequence.current++;
      preparedMapRef.current.clear();
    },
    [],
  );

  // Clear mount-scoped pre-warm cache if app backgrounds so stale PreparedProfile
  // objects never outlive a chooser session.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") {
        preparedMapRef.current.clear();
      }
    });
    return () => subscription.remove();
  }, []);

  useNavTimingStage(
    "profile-chooser",
    "chooser",
    "content",
    screen.kind === "chooser" && profiles.length > 0,
  );
  useNavTimingStage(
    "profile-chooser",
    "chooser",
    "full",
    screen.kind === "chooser" && prewarmSettled,
  );

  const renewScreen = (next: Screen) => {
    currentScreen.current = next;
    setError("");
    setScreen(next);
  };

  const restart = () => {
    sequence.current++;
    working.current = false;
    preparedMapRef.current.clear();
    setBusy(false);
    setTappedProfileKey(null);
    setPrewarmSettled(false);
    cancelPendingProfile();
    refreshRows();
    renewScreen({ kind: "chooser" });
  };

  const run = async (
    action: (isCurrent: () => boolean) => Promise<void>,
    activeKey?: string,
  ) => {
    if (working.current) return;
    const revision = sequence.current;
    const isCurrent = () => revision === sequence.current;
    working.current = true;
    setBusy(true);
    setTappedProfileKey(activeKey ?? null);
    setError("");
    try {
      await action(isCurrent);
    } catch {
      if (isCurrent()) {
        refreshRows();
        setError(t("profiles.could_not_open"));
      }
    } finally {
      if (isCurrent()) {
        working.current = false;
        setBusy(false);
        setTappedProfileKey(null);
      }
    }
  };

  const askPin = (
    profile: PreparedProfile,
    then: PinScreen["proceed"],
    mode: PinScreen["mode"] = "verify",
    switchTargetUserId?: string,
  ) =>
    renewScreen({
      kind: "pin",
      profile,
      mode,
      switchTargetUserId,
      proceed: then,
    });

  const enterAndWarm = async (
    profile: PreparedProfile,
    isCurrent: () => boolean,
    parent?: PreparedProfile,
  ) => {
    await enterPhoneProfile(profile, isCurrent, parent);
    if (isCurrent()) {
      prefetchHomeWave1(queryClient, store, profile.user.Id);
    }
  };

  const enter = (profile: PreparedProfile, parent?: PreparedProfile) =>
    run((isCurrent) => enterAndWarm(profile, isCurrent, parent));

  const pick = async (profile: PreparedProfile, isCurrent: () => boolean) => {
    if (!isCurrent()) return;
    const ceiling = profile.account.ceiling;
    if (
      profile.fresh &&
      needsFirstAvatar(profile.user) &&
      !savedPictures.current.has(profile)
    ) {
      renewScreen({ kind: "picture", profile, required: true });
      return;
    }
    if (ceiling === null && profile.pinLength) {
      askPin(profile, () => enter(profile), "verify", profile.user.Id);
    } else if (ceiling === null && isKidProtected()) {
      if (profile.fresh)
        askPin(profile, () => enter(profile), "create", profile.user.Id);
      else renewScreen({ kind: "pinless", profile });
    } else if (
      profile.fresh &&
      ceiling != null &&
      profilesFor().some(
        (account) =>
          account.userId !== profile.user.Id && account.ceiling == null,
      )
    ) {
      chooseParent(
        (parent) =>
          withAllAdultPins(parent, (proved) =>
            enterAndWarm(profile, isCurrent, proved),
          ),
        profile.user.Id,
      );
    } else if (ceiling != null && requiresParent(ceiling)) {
      renewScreen({
        kind: "parent",
        switchTargetUserId: profile.user.Id,
        proceed: (parent) => enter(profile, parent),
      });
    } else {
      await enterAndWarm(profile, isCurrent);
    }
  };

  const prepare = (account: PhoneProfile) => {
    if (account.ceiling == null && account.hasAccountPin === true) {
      markNavStart("profile-pin", account.userId);
    } else if (account.ceiling != null || account.hasAccountPin === false) {
      markNavStart("home-switch", account.userId);
    }
    void run(async (isCurrent) => {
      try {
        const profile = await getOrPrepareProfile(account);
        if (profile.account.ceiling === null && profile.pinLength) {
          // Ensure profile-pin timing exists if hasAccountPin was unknown/changed.
          markNavStart("profile-pin", profile.user.Id);
        }
        await pick(profile, isCurrent);
      } catch (error) {
        if (isCurrent() && account.ceiling == null && isExpired(error)) {
          renewScreen({ kind: "expired", account });
        } else {
          throw error;
        }
      }
    }, profileKey(account));
  };

  useEffect(() => {
    if (pending) void run((isCurrent) => pick(pending, isCurrent));
  }, [pending]);

  // A kid removed by the parent on the website disappears from the chooser.
  // Refresh pictures at the same time, retaining each PreparedProfile promise
  // in `preparedMapRef` (30s TTL) and batching MMKV updates into one write.
  // Deferred past screen transitions so Android Keystore reads never block Frame 1.
  useEffect(() => {
    if (screen.kind !== "chooser" || !profiles.length) return;
    let alive = true;
    setPrewarmSettled(false);
    const task = InteractionManager.runAfterInteractions(() => {
      if (!alive) return;
      const serverUrl = getServerUrlFromStorage();
      const rows = profilesFor(serverUrl);
      void Promise.all(
        rows.map((account) => getOrPrepareProfile(account).catch(() => null)),
      ).then((results) => {
        if (!alive) return;
        const updated = results
          .filter((profile): profile is PreparedProfile => profile !== null)
          .map((profile) => profile.account);
        batchUpdateSavedAccounts(updated);
        setProfiles(profilesFor(serverUrl));
        setPrewarmSettled(true);
      });
    });
    return () => {
      alive = false;
      task.cancel();
    };
  }, [screen.kind, getOrPrepareProfile, profiles.length]);

  const confirmRemove = (account: PhoneProfile, onRemove: () => void) => {
    Alert.alert(
      t("profiles.confirm_remove_phone", { name: account.username }),
      undefined,
      [
        { text: t("profiles.cancel"), style: "cancel" },
        {
          text: t("profiles.remove_phone"),
          style: "destructive",
          onPress: onRemove,
        },
      ],
    );
  };

  const remove = (account: PhoneProfile) =>
    confirmRemove(
      account,
      () =>
        void run(async (isCurrent) => {
          preparedMapRef.current.delete(profileKey(account));
          await removeSavedCredential(account.serverUrl, account.userId);
          if (isCurrent()) {
            refreshRows();
            renewScreen({ kind: "chooser" });
          }
        }),
    );

  const chooseParent = (
    then: (parent: PreparedProfile) => void | Promise<void>,
    switchTargetUserId?: string,
  ) => renewScreen({ kind: "parent", switchTargetUserId, proceed: then });

  const verifyParent = (
    account: PhoneProfile,
    then: (parent: PreparedProfile) => void | Promise<void>,
    switchTargetUserId?: string,
  ) => {
    markNavStart("profile-pin", account.userId);
    void run(async (isCurrent) => {
      const parent = await getOrPrepareProfile(account);
      if (!isCurrent()) return;
      if (parent.account.ceiling !== null) throw new Error();
      if (parent.pinLength)
        askPin(parent, () => then(parent), "verify", switchTargetUserId);
      else if (!isKidProtected())
        askPin(parent, () => then(parent), "create", switchTargetUserId);
      else renewScreen({ kind: "pinless", profile: parent });
    }, profileKey(account));
  };

  const withAllAdultPins = (
    parent: PreparedProfile,
    proceed: (parent: PreparedProfile) => void | Promise<void>,
  ) =>
    run(async (isCurrent) => {
      if (!grantIsCurrent(parent)) throw new Error();
      const otherAdults = profilesFor().filter(
        (account) =>
          account.userId !== parent.user.Id && account.ceiling == null,
      );
      const checked = await Promise.all(
        otherAdults.map((account) =>
          getOrPrepareProfile(account).then(
            (prepared) => ({ ok: true as const, account, prepared }),
            (error: unknown) => ({ ok: false as const, account, error }),
          ),
        ),
      );
      if (!isCurrent()) return;
      for (const result of checked) {
        if (!result.ok) {
          if (!isExpired(result.error)) throw result.error;
          renewScreen({
            kind: "setupAdults",
            parent,
            other: result.account,
            proceed,
          });
          return;
        }
        const other = result.prepared;
        if (other.account.ceiling === null && !other.pinLength) {
          renewScreen({
            kind: "setupAdults",
            parent,
            other: other.account,
            prepared: other,
            proceed,
          });
          return;
        }
      }
      if (isCurrent() && grantIsCurrent(parent)) await proceed(parent);
    });

  const finishKidSignIn = async (
    owner: PreparedProfile,
    kid: KidSignIn,
    isCurrent: () => boolean,
  ) => {
    if (!isCurrent()) return;
    if (grantIsCurrent(owner)) {
      try {
        await addPhoneKid(owner, kid, isCurrent);
        return;
      } catch (error) {
        if (grantIsCurrent(owner)) throw error;
      }
    }
    if (!isCurrent()) return;
    const parent = await getOrPrepareProfile(owner.account, { force: true });
    if (!isCurrent()) return;
    if (!parent.pinLength) throw new Error(t("profiles.could_not_unlock"));
    askPin(parent, () => run((current) => addPhoneKid(parent, kid, current)));
  };

  const manage = (account: PhoneProfile) =>
    void run(async (isCurrent) => {
      const profile = await getOrPrepareProfile(account);
      if (!isCurrent()) return;
      if (profile.account.ceiling !== null && isKidProtected()) {
        chooseParent(() => renewScreen({ kind: "actions", profile }));
      } else if (profile.pinLength) {
        askPin(profile, () => renewScreen({ kind: "actions", profile }));
      } else if (isKidProtected()) {
        renewScreen({ kind: "pinless", profile });
      } else {
        renewScreen({ kind: "actions", profile });
      }
    }, profileKey(account));

  const rows = (
    accounts: PhoneProfile[],
    onPick: (account: PhoneProfile) => void,
  ) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
      {accounts.map((profile) => {
        const key = profileKey(profile);
        const isTapped = busy && tappedProfileKey === key;
        return (
          <Pressable
            key={key}
            accessibilityRole='button'
            accessibilityLabel={profile.username}
            disabled={busy}
            onPress={() => onPick(profile)}
            style={({ pressed }) => ({
              width: 98,
              gap: 6,
              alignItems: "center",
              opacity: isTapped ? 1 : pressed || busy ? 0.6 : 1,
            })}
          >
            <View style={{ position: "relative" }}>
              <ProfileAvatar profile={profile} />
              {isTapped ? (
                <View
                  pointerEvents='none'
                  style={{
                    position: "absolute",
                    inset: 0,
                    borderRadius: 34,
                    backgroundColor: "rgba(5, 6, 8, 0.55)",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <ActivityIndicator size='small' color={NeonBoard.volt} />
                </View>
              ) : null}
            </View>
            <Text
              variant='body'
              numberOfLines={2}
              style={{ textAlign: "center" }}
            >
              {profile.username}
            </Text>
            {profile.ceiling != null ? (
              <Text variant='meta' muted>
                {t("profiles.kids")}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );

  useEffect(() => {
    if (screen.kind === "chooser" || screen.kind === "addKid") return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      restart();
      return true;
    });
    return () => back.remove();
  }, [screen.kind]);

  if (
    screen.kind === "signIn" ||
    (!profiles.length && screen.kind === "chooser" && !pending)
  ) {
    return <Login onBack={profiles.length ? restart : undefined} />;
  }

  if (screen.kind === "addKid") {
    const { parent } = screen;
    const AddKidFlow = getAddKidFlow();
    return (
      <AddKidFlow
        api={parent.api}
        savedUserIds={profilesFor(parent.account.serverUrl).map(
          (account) => account.userId,
        )}
        onKid={(kid) =>
          finishKidSignIn(parent, kid, () => currentScreen.current === screen)
        }
        onClose={() => {
          lockProfile(parent);
          restart();
        }}
      />
    );
  }

  if (screen.kind === "picture") {
    const { profile, required } = screen;
    const ProfilePicturePicker = getProfilePicturePicker();
    return (
      <ProfilePicturePicker
        api={profile.api}
        user={profile.user}
        firstSignIn={required}
        onSaved={(user) => {
          if (currentScreen.current !== screen || user.Id !== profile.user.Id)
            return;
          if (required) {
            savedPictures.current.add(profile);
            profile.user = {
              ...profile.user,
              PrimaryImageTag: user.PrimaryImageTag,
            };
            profile.account.primaryImageTag = user.PrimaryImageTag ?? undefined;
            void run((isCurrent) => pick(profile, isCurrent));
          } else {
            const { serverUrl, ...account } = profile.account;
            addAccountToServer(serverUrl, "", {
              ...account,
              primaryImageTag: user.PrimaryImageTag ?? undefined,
            });
            restart();
          }
        }}
        onClose={() => {
          if (!required) {
            restart();
            return;
          }
          savedPictures.current.add(profile);
          void run((isCurrent) => pick(profile, isCurrent));
        }}
      />
    );
  }

  const back = (
    <Button variant='border' onPress={restart}>
      {t("profiles.back")}
    </Button>
  );
  return (
    <View
      style={{
        flex: 1,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        backgroundColor: NeonBoard.stage,
      }}
    >
      <ScrollView
        contentContainerStyle={{
          padding: 24,
          gap: 18,
          flexGrow: 1,
          justifyContent: "center",
        }}
      >
        {error ? (
          <Text accessibilityLiveRegion='polite' accent={NeonBoard.red}>
            {error}
          </Text>
        ) : null}
        {screen.kind === "pin" ? (
          <ProfilePin
            key={`${screen.profile.user.Id}:${screen.mode}`}
            profile={screen.profile}
            mode={screen.mode}
            switchTargetUserId={screen.switchTargetUserId}
            onSuccess={screen.proceed}
            onBack={restart}
          />
        ) : null}
        {screen.kind === "chooser" ? (
          <>
            <Text variant='display'>{t("profiles.whos_watching")}</Text>
            {rows(profiles, prepare)}
            <Button
              variant='border'
              disabled={busy}
              onPress={() => renewScreen({ kind: "signIn" })}
            >
              {t("profiles.add_grown_up")}
            </Button>
            {profiles.some((account) => account.ceiling == null) ? (
              <Button
                variant='border'
                disabled={busy}
                onPress={() =>
                  chooseParent((parent) =>
                    withAllAdultPins(parent, (proved) =>
                      renewScreen({ kind: "addKid", parent: proved }),
                    ),
                  )
                }
              >
                {t("profiles.add_kid.title")}
              </Button>
            ) : null}
            <Button
              variant='border'
              disabled={busy}
              onPress={() => renewScreen({ kind: "manage" })}
            >
              {t("profiles.manage")}
            </Button>
          </>
        ) : null}
        {screen.kind === "parent" ? (
          <>
            <Text variant='display'>{t("profiles.choose_grown_up")}</Text>
            {rows(
              profiles.filter((p) => p.ceiling == null),
              (account) =>
                verifyParent(
                  account,
                  screen.proceed,
                  screen.switchTargetUserId,
                ),
            )}
            {back}
          </>
        ) : null}
        {screen.kind === "pinless" ? (
          <>
            <Text variant='display'>
              {t("profiles.needs_pin", {
                name: screen.profile.account.username,
              })}
            </Text>
            <Text muted>{t("profiles.every_adult_needs_pin")}</Text>
            <Button onPress={() => renewScreen({ kind: "signIn" })}>
              {t("profiles.create_pin")}
            </Button>
            <Button
              variant='border'
              disabled={busy}
              onPress={() => void remove(screen.profile.account)}
            >
              {t("profiles.remove_phone")}
            </Button>
            {back}
          </>
        ) : null}
        {screen.kind === "expired" ? (
          <>
            <Text variant='display'>
              {t("profiles.sign_in_again", { name: screen.account.username })}
            </Text>
            <Button onPress={() => renewScreen({ kind: "signIn" })}>
              {t("profiles.sign_in")}
            </Button>
            <Button
              variant='border'
              disabled={busy}
              onPress={() => void remove(screen.account)}
            >
              {t("profiles.remove_phone")}
            </Button>
            {back}
          </>
        ) : null}
        {screen.kind === "setupAdults" ? (
          <>
            <Text variant='display'>{t("profiles.every_adult_needs_pin")}</Text>
            <Text muted>{screen.other.username}</Text>
            {screen.prepared ? (
              <Button
                disabled={busy}
                onPress={() => {
                  const other = screen.prepared;
                  if (!other) return;
                  askPin(
                    other,
                    () => {
                      lockProfile(other);
                      return withAllAdultPins(screen.parent, screen.proceed);
                    },
                    "create",
                  );
                }}
              >
                {t("profiles.create_pin")}
              </Button>
            ) : null}
            <Button
              variant='border'
              disabled={busy}
              onPress={() =>
                confirmRemove(screen.other, () => {
                  void removeSavedCredential(
                    screen.other.serverUrl,
                    screen.other.userId,
                  )
                    .then(() => withAllAdultPins(screen.parent, screen.proceed))
                    .catch(() => setError(t("profiles.could_not_open")));
                })
              }
            >
              {t("profiles.remove_phone")}
            </Button>
            {back}
          </>
        ) : null}
        {screen.kind === "manage" ? (
          <>
            <Text variant='display'>{t("profiles.manage")}</Text>
            {rows(profiles, manage)}
            {isKidProtected() &&
            profiles.every((account) => account.ceiling === null) ? (
              <Button
                variant='border'
                disabled={busy}
                onPress={() =>
                  chooseParent((parent) => {
                    disableKidProtection(parent);
                    restart();
                  })
                }
              >
                {t("profiles.turn_off_protection")}
              </Button>
            ) : null}
            {back}
          </>
        ) : null}
        {screen.kind === "actions" ? (
          <>
            <Text variant='display'>{screen.profile.account.username}</Text>
            <Button
              variant='border'
              onPress={() =>
                renewScreen({ kind: "picture", profile: screen.profile })
              }
            >
              {t("profiles.picture.change_picture")}
            </Button>
            {screen.profile.account.ceiling === null ? (
              <>
                <Button
                  variant='border'
                  disabled={busy}
                  onPress={() =>
                    askPin(
                      screen.profile,
                      restart,
                      screen.profile.pinLength ? "change" : "create",
                    )
                  }
                >
                  {t(
                    screen.profile.pinLength
                      ? "profiles.change_pin"
                      : "profiles.create_pin",
                  )}
                </Button>
                {screen.profile.pinLength &&
                profilesFor().every((account) => account.ceiling === null) ? (
                  <Button
                    variant='border'
                    disabled={busy}
                    onPress={() =>
                      void run(async (isCurrent) => {
                        await writePhonePin(screen.profile, null, isCurrent);
                        if (isCurrent()) restart();
                      })
                    }
                  >
                    {t("profiles.remove_pin")}
                  </Button>
                ) : null}
              </>
            ) : null}
            <Button
              variant='border'
              color='red'
              disabled={busy}
              onPress={() => void remove(screen.profile.account)}
            >
              {t("profiles.remove_phone")}
            </Button>
            {back}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function isExpired(error: unknown): boolean {
  return (
    axios.isAxiosError(error) &&
    (error.response?.status === 401 || error.response?.status === 403)
  );
}
