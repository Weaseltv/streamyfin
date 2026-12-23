import type {
  CultureDto,
  PublicSystemInfo,
  UserConfiguration,
  UserDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  getLocalizationApi,
  getSystemApi,
  getUserApi,
} from "@jellyfin/sdk/lib/utils/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useStore } from "jotai";
import { useCallback, useEffect, useRef } from "react";
import { Platform } from "react-native";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  effectiveSettingsAtom,
  pluginSettingsAtom,
  type Settings,
  useUpdateSettings,
} from "@/utils/atoms/settings";
import {
  ORIGINAL_LANGUAGE,
  supportsOriginalAudioLanguage,
} from "@/utils/jellyfin/serverVersion";
import {
  buildUserConfigurationPayload,
  subtitleModeFromProfile,
} from "@/utils/jellyfin/userConfiguration";
import { invalidateQueriesWhenOnline } from "@/utils/query/networkAwareInvalidate";
import { phoneSignal } from "@/utils/query/phoneSignal";

/**
 * The settings that are not really Streamyfin's own: they mirror fields of the
 * Jellyfin user profile.
 *
 * Streamyfin keeps a local copy because it resolves tracks client-side — for
 * offline downloads, on the item page before any stream is negotiated, and
 * across three playback engines — none of which can wait on the server's
 * PlaybackInfo answer. jellyfin-web needs no local copy because it does no
 * selection of its own; it just renders whatever DefaultAudioStreamIndex /
 * DefaultSubtitleStreamIndex the server computed.
 *
 * The local copy is therefore a cache, not a second setting, and everything
 * that writes one of these keys must write through {@link useMediaPreferences}
 * so the two stay in step.
 */
const SERVER_BACKED_KEYS = [
  "subtitleMode",
  "playDefaultAudioTrack",
  "rememberAudioSelections",
  "rememberSubtitleSelections",
  "defaultAudioLanguage",
  "defaultSubtitleLanguage",
] as const;

export type ServerBackedSetting = (typeof SERVER_BACKED_KEYS)[number];

// Stable reference so a pending cultures query does not churn effect deps.
const EMPTY_CULTURES: CultureDto[] = [];

export interface MediaPreferences {
  settings: Settings | null;
  /** Writes locally *and* mirrors the change to the Jellyfin user profile. */
  updateMediaSettings: (update: Partial<Settings>) => void;
  user: UserDto | undefined;
  cultures: CultureDto[];
  /** The server is new enough to resolve the original-language audio track. */
  supportsOriginalAudioLanguage: boolean;
  /** Every query the audio-language controls depend on has answered. */
  isReady: boolean;
}

/**
 * Two-way binding between the local settings atom and the Jellyfin user
 * profile: seeds the local copy from the server on mount, and mirrors local
 * edits back.
 *
 * Shared by the mobile settings screens (via MediaProvider) and the TV settings
 * screen, which has no provider of its own — without a single owner the two
 * platforms drift, which is exactly how an Apple TV ends up resolving tracks
 * from a preference the phone had already set on the server.
 */
export function useMediaPreferences(): MediaPreferences {
  const settings = useAtomValue(effectiveSettingsAtom);
  const pluginSettings = useAtomValue(pluginSettingsAtom);
  const updateSettings = useUpdateSettings();
  const api = useAtomValue(apiAtom);
  const store = useStore();
  const queryClient = useQueryClient();

  const { data: user, isPlaceholderData: isUserPlaceholder } = useQuery<
    UserDto | undefined
  >({
    queryKey: ["authUser"],
    queryFn: async (context) => {
      if (!api) return undefined;
      const res = await getUserApi(api).getCurrentUser({
        signal: phoneSignal(context, Platform.isTV),
      });
      return res.data;
    },
    placeholderData: (previousData) => {
      if (previousData) return previousData;
      const current = store.get(userAtom);
      return current?.Configuration ? current : undefined;
    },
    enabled: !!api,
    staleTime: 60 * 1000,
  });

  // Kept aligned with the other consumers of this key (useJellyfinServerId,
  // the Streamystats components): same shape, same nullable contract.
  const { data: serverInfo, isSuccess: isServerInfoAvailable } = useQuery({
    queryKey: ["jellyfin", "serverInfo"],
    queryFn: async (context): Promise<PublicSystemInfo | null> => {
      if (!api) return null;
      return (
        await getSystemApi(api).getPublicSystemInfo({
          signal: phoneSignal(context, Platform.isTV),
        })
      ).data;
    },
    enabled: !!api,
    staleTime: 43200000, // 12 hours
  });
  const supportsOriginalLanguage =
    isServerInfoAvailable && supportsOriginalAudioLanguage(serverInfo?.Version);

  const { data: cultures = EMPTY_CULTURES, isSuccess: areCulturesAvailable } =
    useQuery({
      queryKey: ["cultures"],
      queryFn: async (context) => {
        if (!api) return EMPTY_CULTURES;
        const res = await getLocalizationApi(api).getCultures({
          signal: phoneSignal(context, Platform.isTV),
        });
        return res.data;
      },
      enabled: !!api,
      staleTime: 43200000, // 12 hours
    });

  // Keyed on the queries having answered, not on the payload being non-empty:
  // a server legitimately returning no culture would otherwise pin the audio
  // settings in their loading state forever.
  const isReady = !!user && isServerInfoAvailable && areCulturesAvailable;

  /**
   * Our running belief about what the server's configuration holds.
   *
   * Jellyfin replaces the whole configuration on write, so each PATCH has to
   * merge onto a baseline. Reading that baseline straight off `user` is wrong:
   * `user` only refreshes once the invalidation round-trips, so two edits inside
   * that window both merge onto the same pre-edit snapshot and the second
   * silently reverts the first — toggle two settings quickly and one of them
   * comes back on its own. Folding each write into the baseline keeps a burst of
   * edits additive.
   */
  const serverConfigRef = useRef<UserConfiguration | undefined>(
    user?.Configuration ?? undefined,
  );
  useEffect(() => {
    if (user?.Configuration) serverConfigRef.current = user.Configuration;
  }, [user]);

  /**
   * Apply a partial configuration on top of the server's own copy, so
   * preferences this client did not touch are never overwritten.
   *
   * Resolves true when the server accepted the write.
   */
  const updateUserConfiguration = useCallback(
    async (
      configuration: Partial<UserConfiguration>,
      { invalidateItems = false }: { invalidateItems?: boolean } = {},
    ): Promise<boolean> => {
      if (!api) return false;
      const merged = { ...serverConfigRef.current, ...configuration };
      try {
        await getUserApi(api).updateUserConfiguration({
          userConfiguration: merged,
        });
        serverConfigRef.current = merged;
        void invalidateQueriesWhenOnline(queryClient, {
          queryKey: ["authUser"],
        });
        if (invalidateItems) {
          // Audio/subtitle preferences feed the server-computed
          // DefaultAudio/SubtitleStreamIndex carried by each item's MediaSources.
          void invalidateQueriesWhenOnline(queryClient, { queryKey: ["item"] });
        }
        return true;
      } catch {
        // Offline or a server that rejects the write: the local copy still
        // applies, and the next mount re-seeds from whatever the server has.
        return false;
      }
    },
    [api, queryClient],
  );

  const updateMediaSettings = useCallback(
    (update: Partial<Settings>) => {
      // Admin-locked audio keys must reach neither local storage nor the server.
      if (
        ("defaultAudioLanguage" in update &&
          (pluginSettings?.defaultAudioLanguage?.locked ||
            pluginSettings?.playDefaultAudioTrack?.locked)) ||
        ("playDefaultAudioTrack" in update &&
          pluginSettings?.playDefaultAudioTrack?.locked)
      ) {
        return;
      }

      // The audio-language write depends on the cultures list and on the server
      // version gate, so it waits for them. Every other setting, including the
      // client-only subtitle appearance ones, stays writable meanwhile.
      if ("defaultAudioLanguage" in update && !isReady) return;

      let nextUpdate = update;
      if ("defaultAudioLanguage" in update) {
        const picksOriginal =
          update.defaultAudioLanguage?.ThreeLetterISOLanguageName ===
          ORIGINAL_LANGUAGE;
        const clearsPreference = update.defaultAudioLanguage === null;
        const leavesOriginal =
          !picksOriginal &&
          supportsOriginalLanguage &&
          settings?.defaultAudioLanguage?.ThreeLetterISOLanguageName ===
            ORIGINAL_LANGUAGE;

        // Jellyfin short-circuits to the default-flagged stream when
        // PlayDefaultAudioTrack is set, which defeats the original-language pick
        // (MediaStreamSelector.GetDefaultAudioStreamIndex).
        if (picksOriginal) {
          nextUpdate = { ...update, playDefaultAudioTrack: false };
        } else if (leavesOriginal && clearsPreference) {
          // Restore the Jellyfin default only when the preference is cleared for
          // good. Switching straight to a real language keeps the flag off, since
          // turning it back on would send the server back to the default-flagged
          // stream and ignore the language that was just picked.
          nextUpdate = { ...update, playDefaultAudioTrack: true };
        }
      }

      updateSettings(nextUpdate);

      const configuration = buildUserConfigurationPayload(nextUpdate);
      if (Object.keys(configuration).length === 0) return;
      void updateUserConfiguration(configuration, { invalidateItems: true });
    },
    [
      isReady,
      pluginSettings?.defaultAudioLanguage?.locked,
      pluginSettings?.playDefaultAudioTrack?.locked,
      settings,
      supportsOriginalLanguage,
      updateSettings,
      updateUserConfiguration,
    ],
  );

  // Seed the local copy from the server profile — once per user, not once per
  // refetch.
  //
  // `updateMediaSettings` invalidates ["authUser"], so every edit produces a
  // fresh `user` object moments later. Seeding on that would write the server's
  // value back over the change the user just made: the control flips and then
  // snaps back, which is indistinguishable from a dead control. Seeding is a
  // session-start concern, so it keys off the user's identity instead.
  //
  // The server-side correction below is deliberately NOT under that guard. The
  // two are separate concerns with separate lifetimes: seeding is once per
  // session, while the correction is a convergence step whose own condition is
  // self-extinguishing — once the server is fixed, `PlayDefaultAudioTrack` reads
  // false and it stops matching. Gating both on one key means widening that key
  // by hand for every input the correction reads, and missing one silently
  // disables the correction: keyed on the admin lock alone, a `serverInfo`
  // refetch that flips `supportsOriginalLanguage` on — which any of the five
  // other consumers of that query key can trigger — would re-run this effect,
  // hit the unchanged key, and return before the correction was even evaluated.
  const playDefaultAudioTrackLocked =
    pluginSettings?.playDefaultAudioTrack?.locked;
  const seededForUserId = useRef<string | null>(null);
  const correctedForUserId = useRef<string | null>(null);
  useEffect(() => {
    // Seeding happens once per user, so it waits for the server's own answer:
    // the placeholder is the profile as it was at sign-in.
    if (!isReady || isUserPlaceholder || !user?.Id) return;

    const config = user.Configuration;
    const userAudioPreference = config?.AudioLanguagePreference;
    const findCulture = (code: string | null | undefined) =>
      code
        ? cultures.find((c) => c.ThreeLetterISOLanguageName === code)
        : undefined;

    // A server carrying both the original-language preference and
    // PlayDefaultAudioTrack keeps falling back to the default-flagged stream.
    // Correct it server-side, but never at the cost of the other preferences:
    // the write below only carries that single field.
    const correctsPlayDefaultAudioTrack =
      supportsOriginalLanguage &&
      userAudioPreference === ORIGINAL_LANGUAGE &&
      config?.PlayDefaultAudioTrack === true &&
      !playDefaultAudioTrackLocked;

    if (seededForUserId.current !== user.Id) {
      seededForUserId.current = user.Id;

      const currentSettings = store.get(effectiveSettingsAtom);
      // Only keys the server actually sent. Spreading an absent field in as
      // `undefined` would blank a perfectly good local value — and a toggle
      // whose value is `undefined` renders off and refuses to stay on.
      const seed: Partial<Settings> = {};
      // A fresh Jellyfin account carries factory values: no subtitle
      // language ("") and mode "Default". The empty language must not erase
      // the app's English fallback for accounts without a chosen language.
      // Only a chosen subtitle language is taken. Mode is resolved separately
      // so phones with an untouched profile adopt the new None default.
      if (config?.SubtitleLanguagePreference) {
        const nextSubtitleLanguage = findCulture(
          config.SubtitleLanguagePreference,
        );
        if (
          nextSubtitleLanguage?.ThreeLetterISOLanguageName !==
          currentSettings?.defaultSubtitleLanguage?.ThreeLetterISOLanguageName
        ) {
          seed.defaultSubtitleLanguage = nextSubtitleLanguage;
        }
      }
      if (userAudioPreference !== undefined) {
        // The original-language sentinel is not an ISO code and so is absent
        // from the cultures list — it has to be carried through as-is.
        const nextAudioLanguage =
          userAudioPreference === ORIGINAL_LANGUAGE && supportsOriginalLanguage
            ? ({ ThreeLetterISOLanguageName: ORIGINAL_LANGUAGE } as CultureDto)
            : findCulture(userAudioPreference);
        if (
          nextAudioLanguage?.ThreeLetterISOLanguageName !==
          currentSettings?.defaultAudioLanguage?.ThreeLetterISOLanguageName
        ) {
          seed.defaultAudioLanguage = nextAudioLanguage;
        }
      }
      const subtitleMode = subtitleModeFromProfile(
        config?.SubtitleMode,
        Platform.isTV,
      );
      if (subtitleMode !== undefined) seed.subtitleMode = subtitleMode;
      if (config?.PlayDefaultAudioTrack !== undefined) {
        // Seeded from the correction decision, not the raw server field: track
        // resolution reads this local copy and cannot wait for the round trip,
        // so seeding the uncorrected `true` would pick the default-flagged
        // stream for as long as the PATCH is in flight.
        seed.playDefaultAudioTrack = correctsPlayDefaultAudioTrack
          ? false
          : config.PlayDefaultAudioTrack;
      }
      if (config?.RememberAudioSelections !== undefined) {
        seed.rememberAudioSelections = config.RememberAudioSelections;
      }
      if (config?.RememberSubtitleSelections !== undefined) {
        seed.rememberSubtitleSelections = config.RememberSubtitleSelections;
      }

      if (Object.keys(seed).length > 0) updateSettings(seed);
    }

    // Runs on any pass, not just the seeding one — an admin unlock or a server
    // version that only now reports support both surface here. The ref is a
    // de-duplicator, not a lifetime guard: the write is fire-and-forget, so
    // without it a re-run before the refetch lands would PATCH twice. Cleared
    // on failure so a rejected write is retried rather than lost.
    if (
      correctsPlayDefaultAudioTrack &&
      correctedForUserId.current !== user.Id
    ) {
      correctedForUserId.current = user.Id;
      // Keep the local copy in step immediately, for the same reason the seed
      // above does — the round trip is not something track resolution can wait on.
      updateSettings({ playDefaultAudioTrack: false });
      void updateUserConfiguration(
        { PlayDefaultAudioTrack: false },
        { invalidateItems: true },
      ).then((ok) => {
        if (!ok) correctedForUserId.current = null;
      });
    }
  }, [
    user,
    isReady,
    cultures,
    store,
    supportsOriginalLanguage,
    playDefaultAudioTrackLocked,
    updateSettings,
    updateUserConfiguration,
  ]);

  return {
    settings,
    updateMediaSettings,
    user,
    cultures,
    supportsOriginalAudioLanguage: supportsOriginalLanguage,
    isReady,
  };
}
