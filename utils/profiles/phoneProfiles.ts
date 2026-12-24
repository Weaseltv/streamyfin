import type { Api } from "@jellyfin/sdk";
import type { UserDto } from "@jellyfin/sdk/lib/generated-client/models";
import {
  getDisplayPreferencesApi,
  getUserApi,
} from "@jellyfin/sdk/lib/utils/api";
import type * as LocalAuthenticationModule from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { Linking, Platform } from "react-native";
import { storage } from "@/utils/mmkv";
import {
  credentialKey,
  getPreviousServers,
  type SavedServerAccount,
  saveAccountCredential,
} from "@/utils/secureCredentials";
import {
  choseNoPin,
  forgetAllNoPin,
  forgetNoPin,
  rememberNoPin,
} from "./noPinChoice";
import {
  emptyBackoff,
  isNewPin,
  PIN_LENGTH,
  type PinBackoff,
  wrongPin,
} from "./pinRules";

const protectionKey = "weaselplex.phone.kidProtection";
const backoffKey = "weaselplex.phone.pinBackoff";
const preferenceId = "weaselplex-profile";
const preferenceClient = "weaselplex";
const proofDuration = 5 * 60_000;

export const phoneProfilesEnabled = !Platform.isTV && Platform.OS !== "web";

export interface PhoneProfile extends SavedServerAccount {
  serverUrl: string;
}

export interface PreparedProfile {
  api: Api;
  user: UserDto & { Id: string };
  account: PhoneProfile;
  pinLength: number;
  biometric: boolean;
  fresh?: boolean;
  /** Epoch ms when server user & PIN metadata were verified. */
  preparedAt: number;
}

export interface KidSignIn {
  accessToken: string;
  user: UserDto;
  displayName?: string;
}

const profileGrants = new WeakMap<
  PreparedProfile,
  {
    until: number;
    revision?: string;
  }
>();

function grantProfile(profile: PreparedProfile, revision?: string) {
  profileGrants.set(profile, { until: Date.now() + proofDuration, revision });
}

export function profilesFor(serverUrl?: string | null): PhoneProfile[] {
  const servers = getPreviousServers();
  return servers
    .filter((server) => !serverUrl || server.address === serverUrl)
    .flatMap((server) =>
      server.accounts.map((account) => ({
        ...account,
        serverUrl: server.address,
      })),
    );
}

export function isPhoneKid(user?: UserDto | null): boolean {
  return phoneProfilesEnabled && user?.Policy?.MaxParentalRating != null;
}

export function isKidProtected(): boolean {
  return phoneProfilesEnabled && storage.contains(protectionKey);
}

/** Whether a kid profile is saved on this phone (any server). */
export function kidsOnPhone(): boolean {
  return profilesFor().some((account) => account.ceiling !== null);
}

/**
 * Whether this grown-up has to enter or decide something before their profile
 * opens: their PIN, or on a phone with kids whether to go without one. False for
 * a grown-up who chose to go without a PIN, and for every kid.
 */
export function adultNeedsPin(
  profile: Pick<PreparedProfile, "account" | "pinLength">,
): boolean {
  const { ceiling, serverUrl, userId } = profile.account;
  if (ceiling !== null) return false;
  return (
    profile.pinLength > 0 ||
    (isKidProtected() && !choseNoPin(serverUrl, userId))
  );
}

export function requiresParent(ceiling: number): boolean {
  if (!isKidProtected()) return false;
  return ceiling > (storage.getNumber(protectionKey) ?? 0);
}

export function recordCeiling(ceiling: number | null): void {
  if (ceiling !== null || isKidProtected()) {
    storage.set(protectionKey, ceiling ?? Number.MAX_SAFE_INTEGER);
  }
}

export function grantIsCurrent(profile?: PreparedProfile): boolean {
  return !!profile && (profileGrants.get(profile)?.until ?? 0) > Date.now();
}

export function lockProfile(profile: PreparedProfile): void {
  profileGrants.delete(profile);
}

/** Kids added later ask every grown-up again. */
function removeProtection(): void {
  storage.remove(protectionKey);
  forgetAllNoPin();
}

export function disableKidProtection(profile: PreparedProfile): void {
  if (!grantIsCurrent(profile) || kidsOnPhone()) {
    throw new Error("Remove the kid profiles and enter a grown-up PIN first.");
  }
  removeProtection();
  lockProfile(profile);
}

function preferences(profile: { api: Api; user: { Id: string } }) {
  return {
    client: preferenceClient,
    displayPreferencesId: preferenceId,
    userId: profile.user.Id,
  };
}

async function readPreferences(profile: Parameters<typeof preferences>[0]) {
  return (
    await getDisplayPreferencesApi(profile.api).getDisplayPreferences(
      preferences(profile),
      { timeout: 10_000 },
    )
  ).data;
}

function biometricKey(profile: Pick<PreparedProfile, "account">) {
  return `biometric_${credentialKey(profile.account.serverUrl, profile.account.userId)}`;
}

async function hasBiometricFor(
  profile: Pick<PreparedProfile, "account">,
  revision?: string | null,
): Promise<boolean> {
  if (!revision) return false;
  return SecureStore.getItemAsync(biometricKey(profile)).then(
    (enrolled) => enrolled === revision,
    () => false,
  );
}

export async function forgetProfileBiometric(
  serverUrl: string,
  userId: string,
) {
  await SecureStore.deleteItemAsync(
    `biometric_${credentialKey(serverUrl, userId)}`,
  ).catch(() => {});
}

export async function preparePhoneProfile(
  api: Api,
  account: PhoneProfile,
  fresh = false,
  knownUser?: UserDto,
): Promise<PreparedProfile> {
  const hasUsableKnownUser =
    !!knownUser &&
    !!knownUser.Policy &&
    knownUser.Id === account.userId &&
    !knownUser.Policy.IsDisabled;

  const userPromise = hasUsableKnownUser
    ? Promise.resolve(knownUser)
    : getUserApi(api)
        .getCurrentUser({ timeout: 10_000 })
        .then((res) => res.data);

  // Fire adult PIN preferences in parallel with getCurrentUser (cutting 2 RTTs -> 1 RTT).
  // Catch speculative errors so:
  // 1) If getCurrentUser fails (e.g. 401), its error surfaces cleanly without unhandled rejections.
  // 2) If the server reports a kid ceiling, any prefs result/error is discarded.
  // 3) If the server confirms an adult (ceiling === null), a prefs error IS rethrown (fail-closed).
  const prefetchPrefs = hasUsableKnownUser
    ? knownUser.Policy?.MaxParentalRating == null
    : account.ceiling == null;
  const prefsPromise = prefetchPrefs
    ? readPreferences({ api, user: { Id: account.userId } }).then(
        (data) => ({ ok: true as const, data }),
        (error: unknown) => ({ ok: false as const, error }),
      )
    : null;

  const [user, prefsResult] = await Promise.all([
    userPromise,
    prefsPromise ?? Promise.resolve(null),
  ]);

  if (!user.Policy || user.Id !== account.userId || user.Policy.IsDisabled) {
    throw new Error("Sign this profile in again.");
  }
  const ceiling = user.Policy.MaxParentalRating ?? null;
  const details = { api, user: { ...user, Id: account.userId } };
  let prefs: Record<string, string | null> | null | undefined = null;
  if (ceiling === null) {
    if (prefsResult) {
      if (!prefsResult.ok) throw prefsResult.error;
      prefs = prefsResult.data.CustomPrefs;
    } else {
      // Edge case: a saved kid profile had its rating ceiling removed on server.
      prefs = (await readPreferences(details)).CustomPrefs;
    }
  }
  const pinLength = prefs?.pin?.length ?? 0;
  if (pinLength > 0) forgetNoPin(account.serverUrl, account.userId);
  const biometric =
    pinLength > 0 && (await hasBiometricFor({ account }, prefs?.pinUpdatedAt));

  return {
    ...details,
    account: {
      ...account,
      ceiling,
      hasAccountPin: pinLength > 0,
      primaryImageTag: user.PrimaryImageTag ?? undefined,
    },
    pinLength,
    biometric,
    fresh,
    preparedAt: Date.now(),
  };
}

export async function savePhoneProfile(
  profile: PreparedProfile,
): Promise<void> {
  if (!profile.api.accessToken) throw new Error("Sign this profile in again.");
  await saveAccountCredential({
    ...profile.account,
    serverName: "",
    securityType: "none",
    token: profile.api.accessToken,
  });
}

export function pinBackoff(): PinBackoff {
  const value = storage.getString(backoffKey);
  return value ? (JSON.parse(value) as PinBackoff) : emptyBackoff;
}

let pinAttempt: Promise<boolean> | undefined;

export function verifyPhonePin(
  profile: PreparedProfile,
  pin: string,
  isCurrent: () => boolean,
): Promise<boolean> {
  if (pinAttempt || profile.account.ceiling !== null)
    return Promise.resolve(false);
  pinAttempt = (async () => {
    const previous = pinBackoff();
    const now = Date.now();
    if (previous.until > now) return false;
    const { CustomPrefs } = await readPreferences(profile);
    const stored = CustomPrefs?.pin;
    profile.pinLength = stored?.length ?? 0;
    if (!stored || !/^[UDLR]+$/.test(pin) || pin !== stored) {
      storage.set(backoffKey, JSON.stringify(wrongPin(previous, now)));
      return false;
    }
    storage.remove(backoffKey);
    if (!isCurrent()) return false;
    const revision = CustomPrefs?.pinUpdatedAt ?? undefined;
    profile.biometric = await hasBiometricFor(profile, revision);
    if (!isCurrent()) return false;
    grantProfile(profile, revision);
    return true;
  })().finally(() => {
    pinAttempt = undefined;
  });
  return pinAttempt;
}

/** Reads the account's PIN; one found there ends a choice to go without. */
async function accountHasPin(profile: PreparedProfile): Promise<boolean> {
  const { CustomPrefs } = await readPreferences(profile);
  profile.pinLength = CustomPrefs?.pin?.length ?? 0;
  profile.account.hasAccountPin = profile.pinLength > 0;
  if (!profile.pinLength) return false;
  forgetNoPin(profile.account.serverUrl, profile.account.userId);
  return true;
}

/**
 * This grown-up accepted the warning: this phone remembers that they go without
 * a PIN, and they are unlocked as after a correct one. False, with nothing
 * saved, if their account has a PIN after all.
 */
export async function continueWithoutPin(
  profile: PreparedProfile,
  isCurrent: () => boolean,
): Promise<boolean> {
  if (profile.account.ceiling !== null) return false;
  if ((await accountHasPin(profile)) || !isCurrent()) return false;
  rememberNoPin(profile.account.serverUrl, profile.account.userId);
  grantProfile(profile);
  return true;
}

/**
 * The unlock a correct PIN gives, for a grown-up who has none by choice. False
 * for anyone else, and when their account got a PIN meanwhile.
 */
export async function unlockWithoutPin(
  profile: PreparedProfile,
): Promise<boolean> {
  const { ceiling, serverUrl, userId } = profile.account;
  if (ceiling !== null || !choseNoPin(serverUrl, userId)) return false;
  if (await accountHasPin(profile)) return false;
  grantProfile(profile);
  return true;
}

/** The saved grown-ups of this server who chose to go without a PIN. */
export function grownUpsWithoutPin(serverUrl: string): PhoneProfile[] {
  return profilesFor(serverUrl).filter(
    (account) =>
      account.ceiling === null && choseNoPin(serverUrl, account.userId),
  );
}

/**
 * Creates, changes or (null) removes the account's PIN. Removing it on a phone
 * with kids is the grown-up's choice to go without one: ask with the warning
 * first. Kid protection stays on then.
 */
export async function writePhonePin(
  profile: PreparedProfile,
  pin: string | null,
  isCurrent: () => boolean,
): Promise<void> {
  if (profile.account.ceiling !== null || (pin !== null && !isNewPin(pin))) {
    throw new Error("Enter four arrows.");
  }
  const data = await readPreferences(profile);
  if (!isCurrent()) return;
  const hadPin = Boolean(data.CustomPrefs?.pin);
  if (
    (hadPin || pin === null) &&
    (!grantIsCurrent(profile) ||
      profileGrants.get(profile)?.revision !==
        (data.CustomPrefs?.pinUpdatedAt ?? undefined))
  ) {
    throw new Error("Enter the current PIN first.");
  }

  const revision = new Date().toISOString();
  await getDisplayPreferencesApi(profile.api).updateDisplayPreferences(
    {
      ...preferences(profile),
      displayPreferencesDto: {
        ...data,
        CustomPrefs: {
          ...data.CustomPrefs,
          pin: pin ?? "",
          pinUpdatedAt: revision,
        },
      },
    },
    { timeout: 10_000 },
  );
  profile.pinLength = pin ? PIN_LENGTH : 0;
  profile.account.hasAccountPin = pin !== null;
  const { serverUrl, userId } = profile.account;
  const withKids = kidsOnPhone();
  if (pin) forgetNoPin(serverUrl, userId);
  else if (withKids) rememberNoPin(serverUrl, userId);
  await forgetProfileBiometric(profile.account.serverUrl, profile.user.Id);
  profile.biometric = false;
  if (!isCurrent()) return;
  if (pin) grantProfile(profile, revision);
  else if (!withKids) removeProtection();
}

function localAuthentication(): typeof LocalAuthenticationModule {
  // Expo doesn't supply the native module on tvOS.
  return require("expo-local-authentication");
}

let cachedBiometricsPromise: Promise<string | null> | undefined;

export function clearBiometricsCache(): void {
  cachedBiometricsPromise = undefined;
}

export async function availableBiometrics(
  forceRefresh = false,
): Promise<string | null> {
  if (!phoneProfilesEnabled) return null;
  if (forceRefresh) cachedBiometricsPromise = undefined;
  if (!cachedBiometricsPromise) {
    cachedBiometricsPromise = (async () => {
      const LocalAuthentication = localAuthentication();
      const [enrolled, types] = await Promise.all([
        LocalAuthentication.getEnrolledLevelAsync(),
        LocalAuthentication.supportedAuthenticationTypesAsync(),
      ]);
      if (enrolled < LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG)
        return null;
      if (
        types.includes(
          LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION,
        )
      ) {
        return Platform.OS === "ios" ? "Face ID" : "Face unlock";
      }
      if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
        return Platform.OS === "ios" ? "Touch ID" : "Fingerprint";
      }
      return null;
    })().catch((error) => {
      cachedBiometricsPromise = undefined;
      throw error;
    });
  }
  return cachedBiometricsPromise;
}

async function authenticateLocally() {
  const result = await localAuthentication().authenticateAsync({
    promptMessage: "Unlock your WeaselPlex profile",
    disableDeviceFallback: true,
    biometricsSecurityLevel: "strong",
  });
  return result.success;
}

export async function enrollProfileBiometric(
  profile: PreparedProfile,
  isCurrent: () => boolean,
): Promise<boolean> {
  if (!grantIsCurrent(profile)) return false;
  const { CustomPrefs } = await readPreferences(profile);
  const revision = CustomPrefs?.pinUpdatedAt;
  if (
    !CustomPrefs?.pin ||
    !revision ||
    revision !== profileGrants.get(profile)?.revision ||
    !isCurrent() ||
    !(await authenticateLocally()) ||
    !isCurrent()
  )
    return false;
  // Store only the PIN revision, scoped to this profile and this device.
  await SecureStore.setItemAsync(biometricKey(profile), revision, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  profile.biometric = true;
  return true;
}

export async function unlockProfileBiometric(
  profile: PreparedProfile,
  isCurrent: () => boolean,
): Promise<boolean> {
  if (pinBackoff().until > Date.now() || !profile.biometric) return false;
  const revision = await SecureStore.getItemAsync(biometricKey(profile));
  if (
    !revision ||
    !isCurrent() ||
    !(await authenticateLocally()) ||
    !isCurrent()
  )
    return false;
  const { CustomPrefs } = await readPreferences(profile);
  if (
    !isCurrent() ||
    !CustomPrefs?.pin ||
    revision !== CustomPrefs.pinUpdatedAt
  )
    return false;
  storage.remove(backoffKey);
  grantProfile(profile, revision);
  return true;
}

export function openForgotPin() {
  return Linking.openURL("https://theweasel.tv/weaselplex/profiles");
}
