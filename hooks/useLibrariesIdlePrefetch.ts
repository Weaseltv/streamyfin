import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useRef } from "react";
import { Dimensions, InteractionManager, Platform } from "react-native";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  startupReadySessionAtom,
  startupSessionKey,
} from "@/utils/atoms/startupReady";
import { storage } from "@/utils/mmkv";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import {
  prefetchLibraryLanding,
  prioritizeLibrariesForWarm,
} from "@/utils/query/libraryQueries";

const LIBRARIES_WARM_DELAY_MS = 150;

export interface UseLibrariesIdlePrefetchOptions {
  /** Visible libraries (after hiddenLibraries / books / music filtering). */
  libraries: readonly BaseItemDto[];
  /** True once the Libraries tab has finished loading its initial counts. */
  librariesFull: boolean;
}

/**
 * Serialized, adult-only idle warmer mounted on the phone Libraries hub.
 *
 * Waits for interactions + 150ms after the tab is focused and counts have
 * settled, then warms the top 4 everyday library landings one request at a
 * time. Stops scheduling further steps on blur, unmount, offline transition,
 * or account switch without cancelling an already-in-flight TanStack Query
 * fetch so tapping a library mid-warm adopts it seamlessly.
 */
export function useLibrariesIdlePrefetch({
  libraries,
  librariesFull,
}: UseLibrariesIdlePrefetchOptions): void {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const startupReadySession = useAtomValue(startupReadySessionAtom);
  const queryClient = useQueryClient();
  const store = useStore();
  const isFocused = useIsFocused();

  const librariesRef = useRef(libraries);
  librariesRef.current = libraries;

  const userId = user?.Id;
  const basePath = api?.basePath;
  const sessionKey = startupSessionKey(basePath, userId);
  const startupReady = !!sessionKey && startupReadySession === sessionKey;
  const isAdult =
    !!user && !isPhoneKid(user) && user.Policy?.MaxParentalRating == null;
  const libraryIdsKey = libraries.map((library) => library.Id ?? "").join(",");

  useEffect(() => {
    if (Platform.isTV) return;
    if (!isFocused || !librariesFull || !startupReady || !isAdult) return;
    if (!api || !userId || !basePath) return;
    if (!onlineManager.isOnline()) return;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const isStillValid = (): boolean =>
      !cancelled &&
      onlineManager.isOnline() &&
      store.get(apiAtom) === api &&
      store.get(userAtom)?.Id === userId;

    const unsubscribeOnline = onlineManager.subscribe((online) => {
      if (!online) {
        cancelled = true;
      }
    });

    const runWarm = async () => {
      const targets = prioritizeLibrariesForWarm(librariesRef.current);
      const screenWidth = Dimensions.get("window").width;
      for (const library of targets) {
        if (!isStillValid()) return;
        try {
          await prefetchLibraryLanding(
            queryClient,
            api,
            userId,
            library,
            screenWidth,
            {
              sequential: true,
              storage,
              shouldContinue: isStillValid,
            },
          );
        } catch {
          // Best-effort idle warming.
        }
      }
    };

    const interactionHandle = InteractionManager.runAfterInteractions(() => {
      if (!isStillValid()) return;
      timerId = setTimeout(() => {
        if (!isStillValid()) return;
        void runWarm();
      }, LIBRARIES_WARM_DELAY_MS);
    });

    return () => {
      cancelled = true;
      unsubscribeOnline();
      interactionHandle.cancel();
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [
    isFocused,
    librariesFull,
    startupReady,
    isAdult,
    api,
    userId,
    basePath,
    libraryIdsKey,
    queryClient,
    store,
  ]);
}
