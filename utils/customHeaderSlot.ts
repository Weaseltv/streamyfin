import { useNavigation, useRoute } from "expo-router";
import {
  type DependencyList,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { Platform } from "react-native";

export type HeaderRightRenderer = (props: {
  tintColor?: string;
  canGoBack?: boolean;
}) => ReactNode;

type Listener = () => void;

const slots = new Map<string, HeaderRightRenderer>();
const listenersByKey = new Map<string, Set<Listener>>();

function notify(routeKey: string) {
  const listeners = listenersByKey.get(routeKey);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

export function setCustomHeaderRight(
  routeKey: string,
  renderer: HeaderRightRenderer | undefined,
) {
  const prev = slots.get(routeKey);
  if (renderer === undefined) {
    if (prev === undefined) return;
    slots.delete(routeKey);
    notify(routeKey);
    return;
  }
  if (prev === renderer) return;
  slots.set(routeKey, renderer);
  notify(routeKey);
}

export function getCustomHeaderRight(
  routeKey: string,
): HeaderRightRenderer | undefined {
  return slots.get(routeKey);
}

function subscribeCustomHeaderRight(
  routeKey: string,
  listener: Listener,
): () => void {
  let set = listenersByKey.get(routeKey);
  if (!set) {
    set = new Set();
    listenersByKey.set(routeKey, set);
  }
  set.add(listener);
  return () => {
    const current = listenersByKey.get(routeKey);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) listenersByKey.delete(routeKey);
  };
}

export function useCustomHeaderRight(
  routeKey: string,
): HeaderRightRenderer | undefined {
  const subscribe = useCallback(
    (onStoreChange: Listener) =>
      subscribeCustomHeaderRight(routeKey, onStoreChange),
    [routeKey],
  );
  const getSnapshot = useCallback(() => slots.get(routeKey), [routeKey]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

function getServerSnapshot(): HeaderRightRenderer | undefined {
  return undefined;
}

/**
 * Isolated leaf slot rendered inside custom JS stack headers (`PhoneStackHeader`
 * on Android phones and `SettingsHeading` on both platforms). Updating a route's
 * right actions only re-renders this tiny leaf — never `NativeStackView`,
 * `SceneView`, or hidden `ScreenStackHeaderConfig`.
 */
export const CustomHeaderRightSlot = memo(function CustomHeaderRightSlot({
  routeKey,
  tintColor,
  canGoBack,
  fallback,
}: {
  routeKey: string;
  tintColor?: string;
  canGoBack?: boolean;
  fallback?: HeaderRightRenderer;
}) {
  const renderer = useCustomHeaderRight(routeKey) ?? fallback;
  if (!renderer) return null;
  return renderer({ tintColor, canGoBack }) ?? null;
});

/**
 * Registers right-side header actions for a stack screen without double-mounting
 * on Android (`PhoneStackHeader`) or Settings (`SettingsHeading`).
 *
 * - On custom-JS-header surfaces (`customHeader = true`, default: Android phone),
 *   publishes directly to `customHeaderSlot` so `NativeStackView` does NOT also
 *   mount a hidden duplicate inside `ScreenStackHeaderConfig` and does NOT
 *   re-render the entire stack via `navigation.setOptions`.
 * - On native UIKit headers (iOS non-Settings), delegates to
 *   `navigation.setOptions({ headerRight })` as before.
 */
export function useStackHeaderRight(
  renderer: HeaderRightRenderer | undefined,
  deps: DependencyList,
  options?: { customHeader?: boolean },
) {
  const navigation = useNavigation();
  const route = useRoute();
  const useCustom =
    options?.customHeader ?? (Platform.OS === "android" && !Platform.isTV);
  const hadNativeHeaderRef = useRef(false);

  useEffect(() => {
    if (useCustom) {
      setCustomHeaderRight(route.key, renderer);
      return;
    }
    if (renderer === undefined && !hadNativeHeaderRef.current) return;
    hadNativeHeaderRef.current = Boolean(renderer);
    navigation.setOptions({
      headerRight: renderer,
    });
  }, [navigation, route.key, useCustom, ...deps]);

  useEffect(() => {
    if (!useCustom) return;
    return () => {
      setCustomHeaderRight(route.key, undefined);
    };
  }, [route.key, useCustom]);
}
