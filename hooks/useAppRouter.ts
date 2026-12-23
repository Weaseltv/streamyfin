// Imported from expo-router's bundled copy, NOT "@react-navigation/*": as of
// SDK 56 expo-router's Metro check rejects direct @react-navigation imports.
import { useRouter } from "expo-router";
import { NavigationContext, StackActions } from "expo-router/react-navigation";
import { useCallback, useContext, useMemo } from "react";
import { useOfflineMode } from "@/providers/OfflineModeProvider";

type NavPushGuard = {
  inFlight: boolean;
  listening: boolean;
};

export type LocalStackPushTarget = {
  screenName: string;
  params?: Record<string, unknown>;
};

type StackNavigationStateLike = {
  type?: string;
  key?: string;
  routeNames?: string[];
};

type ParentNavigationStateLike = {
  index?: number;
  routes?: Array<{ name?: string; state?: { key?: string } }>;
};

export type StackNavigationLike = {
  getState?: () => StackNavigationStateLike | undefined;
  getParent?: () =>
    | { getState?: () => ParentNavigationStateLike | undefined }
    | undefined;
};

const GROUP_SEGMENT_RE = /^(\([^/]+\))\/(.+)$/;
const DYNAMIC_SEGMENT_RE = /\[([^\]]+)\]/g;

function hasUnsafeParamForDirectPush(
  params?: Record<string, unknown>,
): boolean {
  if (!params) return false;
  for (const value of Object.values(params)) {
    if (value == null) continue;
    if (typeof value === "string") {
      if (value.includes("%")) return true;
      continue;
    }
    if (typeof value === "number" || typeof value === "boolean") continue;
    // Arrays and objects are serialized differently by Expo Router's resolveHref;
    // fall back to router.push for exact parity.
    return true;
  }
  return false;
}

function normalizeDirectPushParams(
  params?: Record<string, unknown>,
): Record<string, string> | undefined {
  if (!params) return undefined;
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value == null) continue;
    normalized[key] = String(value);
  }
  return normalized;
}

function getCurrentStackGroup(
  navigation: StackNavigationLike,
  stateKey?: string,
): string | undefined {
  const parentState = navigation.getParent?.()?.getState?.();
  if (!parentState?.routes?.length) return undefined;
  if (stateKey) {
    const matched = parentState.routes.find(
      (route) => route.state?.key === stateKey,
    );
    if (matched?.name) return matched.name;
  }
  if (typeof parentState.index === "number") {
    return parentState.routes[parentState.index]?.name;
  }
  return undefined;
}

/**
 * Resolves a local stack `push` target synchronously when the current navigator
 * is a stack whose `routeNames` already contains the target leaf screen.
 *
 * Returning `null` falls back to Expo Router's `router.push(...)` so cross-tab
 * navigation, URL query/hash/percent decoding, relative paths, and nested
 * navigators keep exact Expo Router behavior.
 */
export function resolveLocalStackPush(
  href: unknown,
  navigation: StackNavigationLike | null | undefined,
  isOffline: boolean,
): LocalStackPushTarget | null {
  if (!navigation) return null;
  const state = navigation.getState?.();
  if (
    state?.type !== "stack" ||
    !Array.isArray(state.routeNames) ||
    state.routeNames.length === 0
  ) {
    return null;
  }

  let rawPathname: string;
  let isObjectHref = false;
  let mergedParams: Record<string, unknown> | undefined;

  if (typeof href === "string") {
    rawPathname = href;
  } else if (
    href &&
    typeof href === "object" &&
    "pathname" in href &&
    typeof (href as { pathname?: unknown }).pathname === "string"
  ) {
    const objHref = href as {
      pathname: string;
      params?: Record<string, unknown>;
    };
    rawPathname = objHref.pathname;
    isObjectHref = true;
    const callerParams = (objHref.params ?? {}) as Record<string, unknown>;
    const hasExplicitOffline = "offline" in callerParams;
    mergedParams = {
      ...(isOffline && !hasExplicitOffline ? { offline: "true" } : {}),
      ...callerParams,
    };
  } else {
    return null;
  }

  if (
    !rawPathname?.startsWith("/") ||
    rawPathname.startsWith("//") ||
    rawPathname.includes("://") ||
    rawPathname.includes("..") ||
    rawPathname.includes("?") ||
    rawPathname.includes("#") ||
    rawPathname.includes("%")
  ) {
    return null;
  }

  if (
    !isObjectHref &&
    (rawPathname.includes("[") || rawPathname.includes("]"))
  ) {
    return null;
  }

  if (hasUnsafeParamForDirectPush(mergedParams)) {
    return null;
  }

  let normalized = rawPathname.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!normalized) return null;

  const currentGroup = getCurrentStackGroup(navigation, state.key);

  if (normalized.startsWith("(auth)/(tabs)/")) {
    const afterTabs = normalized.slice("(auth)/(tabs)/".length);
    const match = GROUP_SEGMENT_RE.exec(afterTabs);
    if (!match) return null;
    const [, targetGroup, rest] = match;
    if (!currentGroup || targetGroup !== currentGroup) return null;
    normalized = rest;
  } else if (normalized.startsWith("(auth)/")) {
    const afterAuth = normalized.slice("(auth)/".length);
    if (!afterAuth || afterAuth.startsWith("(")) return null;
    normalized = afterAuth;
  } else if (normalized.startsWith("(")) {
    const match = GROUP_SEGMENT_RE.exec(normalized);
    if (!match) return null;
    const [, targetGroup, rest] = match;
    if (!currentGroup || targetGroup !== currentGroup) return null;
    normalized = rest;
  }

  if (
    !normalized ||
    normalized === "index" ||
    normalized === "livetv" ||
    normalized.includes("(") ||
    normalized.includes(")")
  ) {
    return null;
  }

  const routeNames = state.routeNames;
  let matchedScreenName: string | null = null;
  if (routeNames.includes(normalized)) {
    matchedScreenName = normalized;
  } else if (!normalized.endsWith("/index") && !normalized.includes("[")) {
    const indexCandidate = `${normalized}/index`;
    if (routeNames.includes(indexCandidate)) {
      matchedScreenName = indexCandidate;
    }
  }

  if (!matchedScreenName) return null;

  if (matchedScreenName.includes("[")) {
    if (!isObjectHref) return null;
    DYNAMIC_SEGMENT_RE.lastIndex = 0;
    let match = DYNAMIC_SEGMENT_RE.exec(matchedScreenName);
    let sawDynamicParam = false;
    while (match !== null) {
      sawDynamicParam = true;
      const paramName = match[1];
      if (paramName.startsWith("...") || paramName.startsWith("[")) {
        return null;
      }
      const value = mergedParams?.[paramName];
      if (
        (typeof value !== "string" && typeof value !== "number") ||
        String(value).length === 0
      ) {
        return null;
      }
      match = DYNAMIC_SEGMENT_RE.exec(matchedScreenName);
    }
    if (!sawDynamicParam) return null;
  }

  return {
    screenName: matchedScreenName,
    params: normalizeDirectPushParams(mergedParams),
  };
}

/**
 * Shared per-navigation push re-entry guard. Collapses 100+ per-card
 * `navigation.addListener("focus")` subscriptions on Home/grids down to at
 * most one listener lazily attached on the first `push()` per navigator, and
 * releases automatically when the navigator is GC'd.
 */
const navPushGuards = new WeakMap<object, NavPushGuard>();

function getNavPushGuard(navigation: object): NavPushGuard {
  let guard = navPushGuards.get(navigation);
  if (!guard) {
    guard = { inFlight: false, listening: false };
    navPushGuards.set(navigation, guard);
  }
  return guard;
}

/** How long a push may take to blur its screen before the guard lets go. */
export const PUSH_GUARD_RELEASE_MS = 500;

type GuardedNavigation = object & {
  isFocused?: () => boolean;
  addListener?: (event: any, callback: () => void) => unknown;
};

/**
 * Takes the push guard for [navigation], or returns undefined when a push is
 * already under way or its screen is not focused. Call the returned function
 * to let go early.
 *
 * Coming back to the screen releases the guard. That alone is not enough:
 * hosts mounted beside the navigator (the long-press sheet, the request
 * banner, notification taps) hold the ROOT navigation, which never blurs, so
 * it never gets a "focus" event and one push would lock them for good. If the
 * push hasn't blurred the screen shortly after, the guard is released too.
 */
export function takeNavPushGuard(
  navigation: GuardedNavigation,
): (() => void) | undefined {
  const guard = getNavPushGuard(navigation);
  if (navigation.isFocused?.() === false || guard.inFlight) return undefined;
  const release = () => {
    guard.inFlight = false;
  };
  if (!guard.listening && typeof navigation.addListener === "function") {
    guard.listening = true;
    navigation.addListener("focus", release);
  }
  guard.inFlight = true;
  setTimeout(() => {
    if (navigation.isFocused?.() !== false) release();
  }, PUSH_GUARD_RELEASE_MS);
  return release;
}

/**
 * Drop-in replacement for expo-router's useRouter that automatically
 * preserves offline state across navigation and guards against duplicate
 * screens from rapid taps.
 *
 * - For object-form navigation, automatically adds offline=true when in offline context
 * - For string URLs, passes through unchanged (caller handles offline param)
 * - push() is a no-op while the source screen is not focused, so taps fired
 *   before the pushed screen has rendered (slow devices) can't stack duplicates
 * - Local stack routes dispatch `StackActions.push` synchronously to avoid
 *   Expo Router's async routingQueue / URL-matching delay
 *
 * @example
 * import useRouter from "@/hooks/useAppRouter";
 *
 * const router = useRouter();
 * router.push({ pathname: "/items/page", params: { id: item.Id } }); // offline added automatically
 */
export function useAppRouter() {
  const router = useRouter();
  const isOffline = useOfflineMode();

  // Optional: undefined when used outside a navigator (root layout, providers).
  // When present it reflects the focus state of the screen this hook lives in.
  const navigation = useContext(NavigationContext);

  const push = useCallback(
    (href: Parameters<typeof router.push>[0]) => {
      // Rapid-push guard: a push blurs the source screen synchronously in the
      // navigation state (only the native render is slow). Also guards Android
      // TV duplicate select presses fired in the same JS batch before blur.
      // No navigation context => nothing to guard (deep-link pushes from root).
      let releaseGuard: (() => void) | undefined;
      if (navigation) {
        releaseGuard = takeNavPushGuard(navigation);
        if (!releaseGuard) return;
      }
      try {
        const localPush = resolveLocalStackPush(href, navigation, isOffline);
        if (localPush && typeof navigation?.dispatch === "function") {
          navigation.dispatch(
            StackActions.push(localPush.screenName, localPush.params),
          );
        } else if (typeof href === "string") {
          router.push(href as any);
        } else {
          const callerParams = (href.params ?? {}) as Record<string, unknown>;
          const hasExplicitOffline = "offline" in callerParams;
          router.push({
            ...href,
            params: {
              // Only add offline if caller hasn't explicitly set it
              ...(isOffline && !hasExplicitOffline && { offline: "true" }),
              ...callerParams,
            },
          } as any);
        }
      } catch (e) {
        // A push that throws never blurs the screen, so the focus listener
        // would never reset the guard — release it here to avoid a stuck lock.
        releaseGuard?.();
        throw e;
      }
    },
    [router, isOffline, navigation],
  );

  const replace = useCallback(
    (href: Parameters<typeof router.replace>[0]) => {
      if (typeof href === "string") {
        router.replace(href as any);
      } else {
        const callerParams = (href.params ?? {}) as Record<string, unknown>;
        const hasExplicitOffline = "offline" in callerParams;
        router.replace({
          ...href,
          params: {
            // Only add offline if caller hasn't explicitly set it
            ...(isOffline && !hasExplicitOffline && { offline: "true" }),
            ...callerParams,
          },
        } as any);
      }
    },
    [router, isOffline],
  );

  const setParams = useCallback(
    (params: Parameters<typeof router.setParams>[0]) => {
      const callerParams = (params ?? {}) as Record<string, unknown>;
      const hasExplicitOffline = "offline" in callerParams;
      router.setParams({
        // Only add offline if caller hasn't explicitly set it
        ...(isOffline && !hasExplicitOffline && { offline: "true" }),
        ...callerParams,
      });
    },
    [router, isOffline],
  );

  return useMemo(
    () => ({
      ...router,
      push,
      replace,
      setParams,
    }),
    [router, push, replace, setParams],
  );
}

export default useAppRouter;
