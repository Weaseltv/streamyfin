// @ts-expect-error -- bun:test is provided by the Bun runtime (tsconfig excludes bun types)
import * as bunTest from "bun:test";
import { createContext } from "react";

const { afterEach, beforeEach, describe, expect, jest, mock, test } = bunTest;

mock.module("expo-router", () => ({
  useRouter: () => ({
    push: () => {},
    replace: () => {},
    setParams: () => {},
  }),
}));

mock.module("expo-router/react-navigation", () => ({
  NavigationContext: createContext(undefined),
  StackActions: {
    push: (name: string, params?: Record<string, unknown>) => ({
      type: "PUSH",
      payload: { name, params },
    }),
  },
}));

mock.module("@/providers/OfflineModeProvider", () => ({
  useOfflineMode: () => false,
}));

const { PUSH_GUARD_RELEASE_MS, resolveLocalStackPush, takeNavPushGuard } =
  await import("./useAppRouter");

const HOME_ROUTE_NAMES = [
  "index",
  "downloads/index",
  "sessions/index",
  "settings",
  "companion-login",
  "quick-connect-scan",
  "settings/playback-controls/page",
  "settings/audio-subtitles/page",
  "settings/appearance/page",
  "settings/logs/page",
  "settings/plugins/streamystats/page",
  "library/[libraryId]",
  "persons/[personId]",
  "items/page",
  "series/[id]",
  "collections/[collectionId]",
  "livetv",
];

const SEARCH_ROUTE_NAMES = [
  "index",
  "persons/[personId]",
  "items/page",
  "series/[id]",
  "collections/[collectionId]",
  "jellyseerr/page",
  "jellyseerr/person/[personId]",
];

const LIBRARIES_ROUTE_NAMES = [
  "index",
  "[libraryId]",
  "persons/[personId]",
  "items/page",
  "series/[id]",
  "collections/[collectionId]",
  "livetv",
];

function makeStackNav(groupName: string, routeNames: string[], type = "stack") {
  const key = `stack-${groupName}`;
  return {
    getState: () => ({ type, key, routeNames }),
    getParent: () => ({
      getState: () => ({
        index: 0,
        routes: [{ name: groupName, state: { key } }],
      }),
    }),
  };
}

describe("resolveLocalStackPush", () => {
  test("resolves local static routes and known aliases on (home) stack", () => {
    const homeNav = makeStackNav("(home)", HOME_ROUTE_NAMES);

    expect(resolveLocalStackPush("/(auth)/settings", homeNav, false)).toEqual({
      screenName: "settings",
      params: undefined,
    });
    expect(resolveLocalStackPush("/settings", homeNav, false)).toEqual({
      screenName: "settings",
      params: undefined,
    });
    expect(
      resolveLocalStackPush("/settings/playback-controls/page", homeNav, false),
    ).toEqual({
      screenName: "settings/playback-controls/page",
      params: undefined,
    });
    expect(
      resolveLocalStackPush("/(auth)/(tabs)/(home)/downloads", homeNav, false),
    ).toEqual({
      screenName: "downloads/index",
      params: undefined,
    });
    expect(
      resolveLocalStackPush("/(auth)/(tabs)/(home)/sessions", homeNav, false),
    ).toEqual({
      screenName: "sessions/index",
      params: undefined,
    });
    expect(
      resolveLocalStackPush(
        "/(auth)/(tabs)/(home)/quick-connect-scan",
        homeNav,
        false,
      ),
    ).toEqual({
      screenName: "quick-connect-scan",
      params: undefined,
    });
    expect(resolveLocalStackPush("/downloads", homeNav, false)).toEqual({
      screenName: "downloads/index",
      params: undefined,
    });
  });

  test("resolves object hrefs with params and preserves offline merge semantics", () => {
    const homeNav = makeStackNav("(home)", HOME_ROUTE_NAMES);
    const librariesNav = makeStackNav("(libraries)", LIBRARIES_ROUTE_NAMES);
    const searchNav = makeStackNav("(search)", SEARCH_ROUTE_NAMES);

    expect(
      resolveLocalStackPush(
        { pathname: "/items/page", params: { id: "movie-1", card: "movie-1" } },
        homeNav,
        false,
      ),
    ).toEqual({
      screenName: "items/page",
      params: { id: "movie-1", card: "movie-1" },
    });

    expect(
      resolveLocalStackPush(
        { pathname: "/series/[id]", params: { id: "s1", seasonIndex: "2" } },
        homeNav,
        true,
      ),
    ).toEqual({
      screenName: "series/[id]",
      params: { offline: "true", id: "s1", seasonIndex: "2" },
    });

    // Explicit offline param wins over context offline=true
    expect(
      resolveLocalStackPush(
        { pathname: "/items/page", params: { id: "m1", offline: "false" } },
        homeNav,
        true,
      ),
    ).toEqual({
      screenName: "items/page",
      params: { id: "m1", offline: "false" },
    });

    expect(
      resolveLocalStackPush(
        { pathname: "/persons/[personId]", params: { personId: "p1" } },
        homeNav,
        false,
      ),
    ).toEqual({
      screenName: "persons/[personId]",
      params: { personId: "p1" },
    });

    expect(
      resolveLocalStackPush(
        { pathname: "/[libraryId]", params: { libraryId: "lib-1" } },
        librariesNav,
        false,
      ),
    ).toEqual({
      screenName: "[libraryId]",
      params: { libraryId: "lib-1" },
    });

    // /[libraryId] is NOT in (home)'s routeNames -> must fall back
    expect(
      resolveLocalStackPush(
        { pathname: "/[libraryId]", params: { libraryId: "lib-1" } },
        homeNav,
        false,
      ),
    ).toBeNull();

    expect(
      resolveLocalStackPush(
        { pathname: "/jellyseerr/page", params: { mediaTitle: "Dune" } },
        searchNav,
        false,
      ),
    ).toEqual({
      screenName: "jellyseerr/page",
      params: { mediaTitle: "Dune" },
    });
  });

  test("falls back on cross-tab routes, non-stack navigators, and nested navigators", () => {
    const homeNav = makeStackNav("(home)", HOME_ROUTE_NAMES);
    const searchNav = makeStackNav("(search)", SEARCH_ROUTE_NAMES);
    const tabNav = makeStackNav("(home)", HOME_ROUTE_NAMES, "tab");

    // Cross-tab explicit prefix must not push onto current stack
    expect(
      resolveLocalStackPush(
        "/(auth)/(tabs)/(libraries)/items/page",
        homeNav,
        false,
      ),
    ).toBeNull();

    // Settings is only in (home), not (search)
    expect(
      resolveLocalStackPush("/(auth)/settings", searchNav, false),
    ).toBeNull();
    expect(
      resolveLocalStackPush(
        "/(auth)/(tabs)/(home)/downloads",
        searchNav,
        false,
      ),
    ).toBeNull();

    // Non-stack navigator
    expect(resolveLocalStackPush("/settings", tabNav, false)).toBeNull();

    // Root / tab root / nested navigator
    expect(resolveLocalStackPush("/", homeNav, false)).toBeNull();
    expect(
      resolveLocalStackPush("/(auth)/(tabs)/(home)", homeNav, false),
    ).toBeNull();
    expect(
      resolveLocalStackPush({ pathname: "/livetv" }, homeNav, false),
    ).toBeNull();
  });

  test("falls back on query/hash/percent URLs and missing dynamic params", () => {
    const homeNav = makeStackNav("(home)", HOME_ROUTE_NAMES);

    expect(
      resolveLocalStackPush("/items/page?id=abc", homeNav, false),
    ).toBeNull();
    expect(
      resolveLocalStackPush("/settings#section", homeNav, false),
    ).toBeNull();
    expect(
      resolveLocalStackPush("/settings%2Flogs", homeNav, false),
    ).toBeNull();
    expect(
      resolveLocalStackPush(
        { pathname: "/items/page", params: { id: "100%20encoded" } },
        homeNav,
        false,
      ),
    ).toBeNull();
    expect(
      resolveLocalStackPush(
        { pathname: "/items/page", params: { tags: ["a", "b%20c"] } },
        homeNav,
        false,
      ),
    ).toBeNull();

    // String dynamic path (concrete ID) falls back to router.push
    expect(resolveLocalStackPush("/series/123", homeNav, false)).toBeNull();
    expect(resolveLocalStackPush("/series/[id]", homeNav, false)).toBeNull();

    // Missing or empty dynamic param on object href falls back
    expect(
      resolveLocalStackPush(
        { pathname: "/series/[id]", params: {} },
        homeNav,
        false,
      ),
    ).toBeNull();
    expect(
      resolveLocalStackPush(
        { pathname: "/series/[id]", params: { id: "" } },
        homeNav,
        false,
      ),
    ).toBeNull();

    // Array params fall back so Expo Router handles array serialization parity
    expect(
      resolveLocalStackPush(
        { pathname: "/items/page", params: { genreIds: [28, 12] } },
        homeNav,
        false,
      ),
    ).toBeNull();

    // Missing current stack group fails closed on explicit group-prefixed hrefs
    const detachedNav = {
      getState: () => ({
        type: "stack",
        key: "detached",
        routeNames: HOME_ROUTE_NAMES,
      }),
    };
    expect(
      resolveLocalStackPush(
        "/(auth)/(tabs)/(libraries)/items/page",
        detachedNav,
        false,
      ),
    ).toBeNull();

    // Null/undefined params are stripped and primitives stringified to match resolveHref
    expect(
      resolveLocalStackPush(
        {
          pathname: "/persons/[personId]",
          params: { personId: 42, extra: undefined, flag: true, empty: null },
        },
        homeNav,
        false,
      ),
    ).toEqual({
      screenName: "persons/[personId]",
      params: { personId: "42", flag: "true" },
    });
  });
});

describe("takeNavPushGuard", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function fakeNavigation() {
    const onFocus: (() => void)[] = [];
    const nav = {
      focused: true,
      isFocused: () => nav.focused,
      addListener: (_event: string, callback: () => void) => {
        onFocus.push(callback);
      },
      focus: () => {
        nav.focused = true;
        for (const callback of onFocus) callback();
      },
    };
    return nav;
  }

  test("a second tap is ignored; the root navigation, which never blurs, is not locked for good", () => {
    const root = fakeNavigation();
    expect(takeNavPushGuard(root)).toBeDefined();
    expect(takeNavPushGuard(root)).toBeUndefined();
    jest.advanceTimersByTime(PUSH_GUARD_RELEASE_MS - 1);
    expect(takeNavPushGuard(root)).toBeUndefined();
    jest.advanceTimersByTime(1);
    expect(takeNavPushGuard(root)).toBeDefined();
  });

  test("a covered screen stays guarded until it is focused again", () => {
    const screen = fakeNavigation();
    expect(takeNavPushGuard(screen)).toBeDefined();
    screen.focused = false;
    jest.advanceTimersByTime(PUSH_GUARD_RELEASE_MS);
    // Check the guard before dispatching focus, independently of isFocused().
    screen.focused = true;
    expect(takeNavPushGuard(screen)).toBeUndefined();
    screen.focus();
    expect(takeNavPushGuard(screen)).toBeDefined();
  });

  test("a push that throws can let go at once", () => {
    const screen = fakeNavigation();
    takeNavPushGuard(screen)?.();
    expect(takeNavPushGuard(screen)).toBeDefined();
  });
});
