import { InteractionManager, Platform } from "react-native";

type ModuleLoader = {
  id: string;
  load: () => unknown;
};

const warmedModuleIds = new Set<string>();

const SETTINGS_SUBPAGE_LOADERS: readonly ModuleLoader[] = [
  {
    id: "settings-playback",
    load: () =>
      require("@/app/(auth)/(tabs)/(home)/settings/playback-controls/page"),
  },
  {
    id: "settings-audio",
    load: () =>
      require("@/app/(auth)/(tabs)/(home)/settings/audio-subtitles/page"),
  },
  {
    id: "settings-appearance",
    load: () => require("@/app/(auth)/(tabs)/(home)/settings/appearance/page"),
  },
  {
    id: "settings-logs",
    load: () => require("@/app/(auth)/(tabs)/(home)/settings/logs/page"),
  },
];

const KID_SAFE_ROUTE_LOADERS: readonly ModuleLoader[] = [
  {
    id: "series-detail",
    load: () =>
      require("@/app/(auth)/(tabs)/(home,libraries,search,favorites,watchlists,requests)/series/[id]"),
  },
  {
    id: "item-detail",
    load: () =>
      require("@/app/(auth)/(tabs)/(home,libraries,search,favorites,watchlists,requests)/items/page"),
  },
  {
    id: "collection-detail",
    load: () =>
      require("@/app/(auth)/(tabs)/(home,libraries,search,favorites,watchlists,requests)/collections/[collectionId]"),
  },
  {
    id: "person-detail",
    load: () =>
      require("@/app/(auth)/(tabs)/(home,libraries,search,favorites,watchlists,requests)/persons/[personId]"),
  },
  {
    id: "search-results-ui",
    load: () => require("@/components/search/SearchItemWrapper"),
  },
];

const ADULT_ONLY_ROUTE_LOADERS: readonly ModuleLoader[] = [
  {
    id: "jellyseerr-detail",
    load: () =>
      require("@/app/(auth)/(tabs)/(home,libraries,search,favorites,watchlists,requests)/jellyseerr/page"),
  },
  {
    id: "settings-hub",
    load: () => require("@/app/(auth)/(tabs)/(home)/settings"),
  },
  ...SETTINGS_SUBPAGE_LOADERS,
  {
    id: "downloads-page",
    load: () => require("@/app/(auth)/(tabs)/(home)/downloads/index"),
  },
  {
    id: "sessions-page",
    load: () => require("@/app/(auth)/(tabs)/(home)/sessions/index"),
  },
];

const DEFAULT_STAGGER_MS = 50;

function scheduleModuleLoaders(
  loaders: readonly ModuleLoader[],
  isStillValid: () => boolean,
  staggerMs = DEFAULT_STAGGER_MS,
): () => void {
  if (Platform.OS !== "android" || Platform.isTV) {
    return () => {};
  }

  const pending = loaders.filter((entry) => !warmedModuleIds.has(entry.id));
  if (pending.length === 0) {
    return () => {};
  }

  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let interactionHandle: ReturnType<
    typeof InteractionManager.runAfterInteractions
  > | null = null;
  let cursor = 0;

  const step = () => {
    if (cancelled || !isStillValid() || cursor >= pending.length) return;
    const entry = pending[cursor++];
    if (!warmedModuleIds.has(entry.id)) {
      warmedModuleIds.add(entry.id);
      try {
        entry.load();
      } catch {
        // Best-effort bytecode warm; a route error surfaces normally on open.
      }
    }
    if (cancelled || cursor >= pending.length || !isStillValid()) return;
    timer = setTimeout(() => {
      timer = null;
      if (cancelled || !isStillValid()) return;
      interactionHandle = InteractionManager.runAfterInteractions(() => {
        interactionHandle = null;
        step();
      });
    }, staggerMs);
  };

  interactionHandle = InteractionManager.runAfterInteractions(() => {
    interactionHandle = null;
    step();
  });

  return () => {
    cancelled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    interactionHandle?.cancel();
    interactionHandle = null;
  };
}

/**
 * Staggered Android-only idle bytecode warm for `inlineRequires` route modules.
 * Keeps cold-boot TTID fast (~2s) while eliminating cold-tap module evaluation
 * spikes on Detail, Collection, Jellyseerr, Downloads, Sessions, and Settings.
 */
export function scheduleIdlePhoneRouteModuleWarm(
  isStillValid: () => boolean,
  options: { kidMode: boolean; staggerMs?: number },
): () => void {
  const loaders = options.kidMode
    ? KID_SAFE_ROUTE_LOADERS
    : [...KID_SAFE_ROUTE_LOADERS, ...ADULT_ONLY_ROUTE_LOADERS];
  return scheduleModuleLoaders(loaders, isStillValid, options.staggerMs);
}

/**
 * Immediately warms the 4 Settings subpage modules in gentle idle ticks while
 * the user is on the Settings hub (covers quick Home -> Settings visits before
 * Home's full idle warmer finishes).
 */
export function scheduleSettingsSubpageModuleWarm(
  isStillValid: () => boolean,
  staggerMs = 35,
): () => void {
  return scheduleModuleLoaders(
    SETTINGS_SUBPAGE_LOADERS,
    isStillValid,
    staggerMs,
  );
}
