import type { Api } from "@jellyfin/sdk";
import type { UserDto } from "@jellyfin/sdk/lib/generated-client/models";
import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Freshness } from "@/constants/queryFreshness";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { storage } from "@/utils/mmkv";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import {
  loadBatchedIndexedTitles,
  loadIndexedTitles,
  loadTitleIndex,
  parseTitleIndex,
  type SectionMatches,
  serializeTitleIndex,
  type TitleIndex,
  type TitleMatches,
} from "@/utils/titleSearch";

/** One member's index at a time, so the device keeps a single copy (~1–2 MB). */
const STORAGE_KEY = "search_title_index";
/** As on the TV: the saved index is used at once and refreshed in the background once it's older than this. */
const REFRESH_AFTER_MS = 6 * 60 * 60 * 1000;

let restored: TitleIndex | undefined;
let cancelPendingWrite: (() => void) | undefined;

function isRestrictedTitleUser(
  user: Pick<UserDto, "Policy"> | null | undefined,
): boolean {
  return (
    isPhoneKid(user as UserDto | null | undefined) ||
    user?.Policy?.MaxParentalRating != null
  );
}

export function titleIndexOwner(
  api: Pick<Api, "basePath"> | null | undefined,
  user: Pick<UserDto, "Id" | "ServerId" | "Policy"> | null | undefined,
): string | null {
  if (!user?.Id) return null;
  const rating = user.Policy?.MaxParentalRating;
  const ceiling = rating != null ? `:r${rating}` : "";
  return `${user.ServerId ?? api?.basePath ?? ""}:${user.Id}${ceiling}`;
}

/** O(1) in-memory check; never reads or JSON-parses MMKV during render. */
export function getWarmTitleIndex(owner: string): TitleIndex | undefined {
  return restored?.owner === owner ? restored : undefined;
}

/**
 * Parse the member's persisted title index from MMKV into memory off the
 * synchronous render path (called from Home idle warming, tab `onPressIn`, or
 * post-commit `useEffect` on cold Search opens).
 */
export function warmTitleIndexInMemory(owner: string): TitleIndex | undefined {
  if (restored?.owner === owner) return restored;
  restored = parseTitleIndex(storage.getString(STORAGE_KEY), owner);
  return restored;
}

/**
 * Persist the 1–2 MB serialized title index inside `requestIdleCallback` so
 * writing never stalls keystrokes or navigation transitions.
 */
export function scheduleTitleIndexWrite(index: TitleIndex): void {
  cancelPendingWrite?.();
  cancelPendingWrite = undefined;
  const write = () => {
    cancelPendingWrite = undefined;
    try {
      storage.set(STORAGE_KEY, serializeTitleIndex(index));
    } catch (error) {
      console.warn("Failed to save title search index", error);
    }
  };
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(write, { timeout: 5000 });
    cancelPendingWrite = () => {
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(handle);
    };
  } else {
    const handle = setTimeout(write, 0);
    cancelPendingWrite = () => clearTimeout(handle);
  }
}

/**
 * Warm the member's title index in memory and refresh it in the background
 * ONLY if missing or older than 6 hours. Safe to call from Home idle warming.
 */
export async function prefetchTitleIndexIfStale(
  queryClient: QueryClient,
  api: Api | null | undefined,
  user: Pick<UserDto, "Id" | "ServerId" | "Policy"> | null | undefined,
  signal?: AbortSignal,
): Promise<TitleIndex | undefined> {
  if (isRestrictedTitleUser(user)) return undefined;
  const owner = titleIndexOwner(api, user);
  if (!api || !user?.Id || !owner) return undefined;
  const cached = warmTitleIndexInMemory(owner);
  const queryKey = ["search-title-index", owner] as const;
  if (cached && !queryClient.getQueryData(queryKey)) {
    queryClient.setQueryData(queryKey, cached, { updatedAt: cached.at });
  }
  if (cached && Date.now() - cached.at <= REFRESH_AFTER_MS) {
    return cached;
  }
  await queryClient.prefetchQuery({
    queryKey,
    queryFn: async ({ signal: querySignal }) => {
      const effectiveSignal = signal ?? querySignal;
      const index: TitleIndex = {
        owner,
        at: Date.now(),
        titles: await loadTitleIndex(api, user.Id!, effectiveSignal),
      };
      restored = index;
      scheduleTitleIndexWrite(index);
      return index;
    },
    staleTime: REFRESH_AFTER_MS,
    gcTime: Number.POSITIVE_INFINITY,
  });
  return getWarmTitleIndex(owner);
}

/**
 * The member's title index (`utils/titleSearch.ts`), warmed off-render via
 * Home idle / tab `onPressIn` or post-commit on cold Search opens. Search never
 * blocks its first render parsing 1–2 MB from MMKV.
 */
export function useTitleIndex(enabled: boolean) {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const owner = titleIndexOwner(api, user);
  const restricted = isRestrictedTitleUser(user);

  // Track whether MMKV has been checked off-render for the current owner so a
  // cold Search open neither blocks render nor starts a redundant network fetch
  // before checking disk. Kid/restricted profiles never read or write MMKV.
  const [hydratedOwner, setHydratedOwner] = useState<string | null>(() =>
    !restricted && owner && getWarmTitleIndex(owner) ? owner : null,
  );
  const readyForOwner =
    !!owner &&
    (restricted || hydratedOwner === owner || !!getWarmTitleIndex(owner));

  useEffect(() => {
    if (!enabled || !owner || restricted) return;
    const warm = getWarmTitleIndex(owner);
    if (warm) {
      if (hydratedOwner !== owner) setHydratedOwner(owner);
      return;
    }
    let cancelled = false;
    const hydrate = () => {
      if (cancelled) return;
      const parsed = warmTitleIndexInMemory(owner);
      if (parsed) {
        queryClient.setQueryData(["search-title-index", owner], parsed, {
          updatedAt: parsed.at,
        });
      }
      setHydratedOwner(owner);
    };
    const timer = setTimeout(hydrate, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, owner, restricted, hydratedOwner, queryClient]);

  const query = useQuery({
    queryKey: ["search-title-index", owner],
    queryFn: async ({ signal }) => {
      if (!api || !user?.Id || !owner) throw new Error("Not signed in");
      const index: TitleIndex = {
        owner,
        at: Date.now(),
        titles: await loadTitleIndex(api, user.Id, signal),
      };
      if (!restricted) {
        restored = index;
        scheduleTitleIndexWrite(index);
      }
      return index;
    },
    initialData: () =>
      !restricted && owner ? getWarmTitleIndex(owner) : undefined,
    initialDataUpdatedAt: () =>
      !restricted && owner ? getWarmTitleIndex(owner)?.at : undefined,
    staleTime: REFRESH_AFTER_MS,
    // Kept in memory for the session for adults; kid profiles never persist or retain past unmount
    gcTime: restricted ? 0 : Number.POSITIVE_INFINITY,
    structuralSharing: false,
    enabled: enabled && !!api && !!owner && readyForOwner,
  });

  // Search stays mounted once opened, so coming back to it refreshes an old
  // index too
  const { dataUpdatedAt, refetch } = query;
  useFocusEffect(
    useCallback(() => {
      if (
        enabled &&
        owner &&
        readyForOwner &&
        dataUpdatedAt > 0 &&
        Date.now() - dataUpdatedAt > REFRESH_AFTER_MS
      ) {
        void refetch({ cancelRefetch: false });
      }
    }, [enabled, owner, readyForOwner, dataUpdatedAt, refetch]),
  );

  return query.data;
}

/**
 * A section's index matches and typo matches as items, each in rank order. A
 * failure leaves the section with the server's results.
 */
export function useIndexedTitles(
  section: string,
  found: SectionMatches | undefined,
  enabled: boolean,
) {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const matchIds = useMemo(
    () => found?.matches.map((match) => match.id) ?? [],
    [found],
  );
  const typoIds = useMemo(
    () => found?.typos.map((typo) => typo.id) ?? [],
    [found],
  );
  return useQuery({
    queryKey: [
      "search",
      section,
      "index",
      user?.Id,
      matchIds.join(","),
      typoIds.join(","),
    ],
    queryFn: ({ signal }) =>
      api && user?.Id
        ? loadIndexedTitles(api, user.Id, matchIds, typoIds, signal)
        : Promise.resolve({ matches: [], typos: [] }),
    staleTime: Freshness.default,
    enabled:
      enabled && matchIds.length + typoIds.length > 0 && !!api && !!user?.Id,
    retry: false,
  });
}

/**
 * Fetches Movie, Series, and BoxSet index matches in ONE bounded request
 * instead of three parallel `/Items?ids=` calls.
 */
export function useBatchedIndexedTitles(
  found: TitleMatches | undefined,
  enabled: boolean,
) {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const signature = useMemo(() => {
    if (!found) return "";
    const part = (section: SectionMatches) =>
      `${section.matches.map((m) => m.id).join(",")}|${section.typos.map((t) => t.id).join(",")}`;
    const combined = `${part(found.Movie)};${part(found.Series)};${part(found.BoxSet)}`;
    return combined === "|;|;|" ? "" : combined;
  }, [found]);

  return useQuery({
    queryKey: ["search", "batched-index", user?.Id, signature],
    queryFn: ({ signal }) =>
      api && user?.Id && found
        ? loadBatchedIndexedTitles(api, user.Id, found, signal)
        : Promise.resolve({
            Movie: { matches: [], typos: [] },
            Series: { matches: [], typos: [] },
            BoxSet: { matches: [], typos: [] },
          }),
    staleTime: Freshness.default,
    enabled: enabled && signature.length > 0 && !!api && !!user?.Id,
    retry: false,
  });
}
