import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { AppState } from "react-native";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { storage } from "../mmkv";
import {
  isDismissed,
  loadDismissals,
  type NextUpDismissals,
  seriesKey,
  setDismissed,
} from "../nextUpDismissals";

type DismissedByUser = Record<string, string[]>;
const mmkvStorage = () => ({
  getItem: (key: string, initialValue: DismissedByUser): DismissedByUser => {
    try {
      return JSON.parse(storage.getString(key) ?? "null") ?? initialValue;
    } catch {
      return initialValue;
    }
  },
  setItem: (key: string, value: DismissedByUser) =>
    storage.set(key, JSON.stringify(value)),
  removeItem: (key: string) => storage.remove(key),
});

const DISMISSALS_STALE_MS = 60_000;
const FOCUS_REFRESH_THROTTLE_MS = 60_000;
const BACKGROUND_POLL_MS = 5 * 60 * 1000;

export function dismissedNextUpQueryKey(
  basePath: string | null | undefined,
  userId: string | null | undefined,
) {
  return ["home", "nextUpDismissals", basePath ?? "", userId ?? ""] as const;
}

// Migration source only. New dismissals live on Jellyfin, not in this atom.
export const dismissedNextUpAtom = atomWithStorage<DismissedByUser>(
  "dismissedNextUpSeries",
  {},
  mmkvStorage(),
  { getOnInit: true },
);
const imported = new WeakMap<object, Set<string>>();

export const useDismissedNextUp = () => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const byUser = useAtomValue(dismissedNextUpAtom);
  const setByUser = useSetAtom(dismissedNextUpAtom);
  const store = useStore();
  const queryClient = useQueryClient();
  const userId = user?.Id ?? "";
  const queryKey = useMemo(
    () => dismissedNextUpQueryKey(api?.basePath, userId),
    [api?.basePath, userId],
  );
  const stillOwns = useCallback(
    () => store.get(apiAtom) === api && store.get(userAtom)?.Id === userId,
    [store, api, userId],
  );
  const load = useCallback(async () => {
    if (!api || !userId) return {};
    // Query cancellation does not abort server writes. Check identity before
    // starting and again after migrating, so late results cannot affect a new user.
    if (!stillOwns()) throw new Error("Account changed");
    const migrated = imported.get(api) ?? new Set<string>();
    const legacy = migrated.has(userId)
      ? []
      : (store.get(dismissedNextUpAtom)[userId] ?? []);
    const value = await loadDismissals(api, userId, legacy);
    migrated.add(userId);
    imported.set(api, migrated);
    if (legacy.length) {
      setByUser((previous) => ({
        ...previous,
        [userId]: (previous[userId] ?? []).filter((id) => !legacy.includes(id)),
      }));
    }
    return value;
  }, [api, userId, store, setByUser, stillOwns]);
  const query = useQuery({
    queryKey,
    queryFn: load,
    enabled: !!api && !!userId,
    staleTime: DISMISSALS_STALE_MS,
    refetchOnWindowFocus: false,
  });
  const refresh = useCallback(async () => {
    const result = await query.refetch();
    if (result.error) throw result.error;
  }, [query.refetch]);
  const change = useCallback(
    async (seriesId: string | null | undefined, dismissed: boolean) => {
      if (!api || !userId || !seriesId) return;
      if (!stillOwns()) throw new Error("Account changed");
      // Finish any legacy import before a restore, so it cannot be re-added later.
      await load();
      if (!stillOwns()) throw new Error("Account changed");
      const value = await setDismissed(api, userId, seriesId, dismissed);
      if (stillOwns())
        queryClient.setQueryData<NextUpDismissals>(queryKey, value);
    },
    [api, userId, load, stillOwns, queryClient, queryKey],
  );
  const dismiss = useCallback((id: string) => change(id, true), [change]);
  const undismiss = useCallback(
    (id: string | null | undefined) => change(id, false),
    [change],
  );
  const dismissed = useMemo(
    () =>
      new Set([
        ...Object.keys(query.data ?? {}),
        ...(byUser[userId] ?? []).map(seriesKey),
      ]),
    [query.data, byUser, userId],
  );
  const excludeItem = useCallback(
    (item: BaseItemDto) => {
      if (isDismissed(item, query.data ?? {})) return true;
      return (
        item.Type === "Episode" &&
        !!item.SeriesId &&
        (byUser[userId] ?? []).some(
          (id) => seriesKey(id) === seriesKey(item.SeriesId!),
        )
      );
    },
    [query.data, byUser, userId],
  );
  return { dismissed, dismiss, undismiss, excludeItem, refresh };
};

/**
 * Imperative undismiss hook with zero subscriptions, queries, or Set
 * allocations on mount. Reads `apiAtom`, `userAtom`, and `dismissedNextUpAtom`
 * lazily only when invoked (e.g., from `usePlayMedia` and `useMarkAsPlayed`).
 */
export const useUndismissNextUp = () => {
  const store = useStore();
  const queryClient = useQueryClient();

  return useCallback(
    async (seriesId: string | null | undefined) => {
      if (!seriesId) return;
      const api = store.get(apiAtom);
      const userId = store.get(userAtom)?.Id ?? "";
      if (!api || !userId) return;

      const stillOwns = () =>
        store.get(apiAtom) === api && store.get(userAtom)?.Id === userId;

      if (!stillOwns()) throw new Error("Account changed");
      // Finish any legacy import before a restore, so it cannot be re-added later.
      const migrated = imported.get(api) ?? new Set<string>();
      const legacy = migrated.has(userId)
        ? []
        : (store.get(dismissedNextUpAtom)[userId] ?? []);
      await loadDismissals(api, userId, legacy);
      migrated.add(userId);
      imported.set(api, migrated);
      if (legacy.length) {
        store.set(dismissedNextUpAtom, (previous) => ({
          ...previous,
          [userId]: (previous[userId] ?? []).filter(
            (id) => !legacy.includes(id),
          ),
        }));
      }
      if (!stillOwns()) throw new Error("Account changed");
      const value = await setDismissed(api, userId, seriesId, false);
      if (stillOwns()) {
        queryClient.setQueryData<NextUpDismissals>(
          dismissedNextUpQueryKey(api.basePath, userId),
          value,
        );
      }
    },
    [store, queryClient],
  );
};

/**
 * Home owns one foreground subscription; other hook callers share its query.
 * Does NOT call `useDismissedNextUp()` a second time or refetch on initial
 * mount (`useDismissedNextUp` already handles mount fetch), throttles focus
 * returns to >= 60s, and refreshes on AppState foreground return or every 5m.
 */
export function useRefreshDismissedNextUp(active: boolean) {
  const api = useAtomValue(apiAtom);
  const userId = useAtomValue(userAtom)?.Id ?? "";
  const queryClient = useQueryClient();
  const basePath = api?.basePath ?? "";

  const mountedRef = useRef(false);
  const wasActiveRef = useRef(false);
  const lastRefreshAtRef = useRef(0);
  const prevAppStateRef = useRef(AppState.currentState);
  const prevSessionRef = useRef(`${basePath}|${userId}`);

  const queryKey = useMemo(
    () => dismissedNextUpQueryKey(basePath, userId),
    [basePath, userId],
  );

  const maybeInvalidate = useCallback(
    (bypassThrottle = false) => {
      if (!api || !userId || AppState.currentState !== "active") return;
      const now = Date.now();
      if (
        !bypassThrottle &&
        now - lastRefreshAtRef.current < FOCUS_REFRESH_THROTTLE_MS
      ) {
        return;
      }
      const state = queryClient.getQueryState(queryKey);
      if (
        !bypassThrottle &&
        state &&
        state.dataUpdatedAt > 0 &&
        now - state.dataUpdatedAt < DISMISSALS_STALE_MS
      ) {
        return;
      }
      lastRefreshAtRef.current = now;
      void queryClient.invalidateQueries({
        queryKey,
        refetchType: "active",
      });
    },
    [api, userId, queryClient, queryKey],
  );

  useEffect(() => {
    const session = `${basePath}|${userId}`;
    if (prevSessionRef.current !== session) {
      prevSessionRef.current = session;
      mountedRef.current = false;
      wasActiveRef.current = false;
      lastRefreshAtRef.current = 0;
    }

    if (!active || !api || !userId) {
      wasActiveRef.current = false;
      return;
    }

    // Skip the very first active cycle (mount already triggers useDismissedNextUp).
    if (!mountedRef.current) {
      mountedRef.current = true;
      wasActiveRef.current = true;
    } else if (!wasActiveRef.current) {
      wasActiveRef.current = true;
      maybeInvalidate(false);
    }

    const subscription = AppState.addEventListener("change", (nextState) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;
      if (prevState !== "active" && nextState === "active") {
        maybeInvalidate(false);
      }
    });
    const timer = setInterval(() => maybeInvalidate(false), BACKGROUND_POLL_MS);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [active, api, basePath, userId, maybeInvalidate]);
}
