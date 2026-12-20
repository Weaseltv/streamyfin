import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { Tabs } from "expo-router";
import { useAtomValue, useStore } from "jotai";
import {
  type ComponentProps,
  memo,
  useCallback,
  useEffect,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AccessibilityInfo,
  InteractionManager,
  Platform,
  Pressable,
  Text as RNText,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChristmasHat } from "@/components/common/Christmas";
import { glowOf, NeonBoard, sectionAccent } from "@/constants/Colors";
import { rgba, Sizes, Type } from "@/constants/neon";
import { wakeRequestSyncIfStale } from "@/hooks/useRequestStatus";
import {
  getWarmTitleIndex,
  titleIndexOwner,
  warmTitleIndexInMemory,
} from "@/hooks/useTitleSearch";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import {
  requestBadgeCountAtom,
  requestsTabVisibleAtom,
} from "@/utils/atoms/requestStatus";
import { effectiveSettingsAtom } from "@/utils/atoms/settings";
import { markNavStart } from "@/utils/navTiming";
import type { NavTimingKind } from "@/utils/navTimingCore";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { watchlistGridQueryOptions } from "@/utils/query/favorites";
import { libraryCountQueryOptions } from "@/utils/query/libraryCount";
import { userViewsQuery } from "@/utils/query/userViews";
import { badgeLabel } from "@/utils/requestStatus/journal";
import { NavIcon, type NavIconName } from "./NavIcon";
import { Text } from "./Text";

export const NEON_TAB_BAR_HEIGHT = Sizes.tabBar;

/** The bar's size: the iOS regular-width dock is taller and inset. */
export function useNeonTabBarLayout() {
  const { width } = useWindowDimensions();
  const regular = Platform.OS === "ios" && Platform.isPad && width >= 768;
  return {
    height: regular ? 76 : NEON_TAB_BAR_HEIGHT,
    horizontalPadding: regular ? 120 : 0,
  };
}

type BottomTabBarProps = Parameters<
  NonNullable<ComponentProps<typeof Tabs>["tabBar"]>
>[0];

type TabDesign = {
  icon: NavIconName;
  accent: string;
  glow: string;
  androidOverlineStyle: { backgroundColor: string; boxShadow: string };
  androidIconGlowStyle: { boxShadow: string };
  androidActiveLabelStyle: { color: string };
};

/** The TV rail's label colour at rest (`NavDrawer.kt`). */
const LABEL_REST = "#E1E4EC";
const LABEL_REST_STYLE = { color: LABEL_REST } as const;

function makeTabDesign(icon: NavIconName, accent: string): TabDesign {
  const glow = glowOf(accent);
  return {
    icon,
    accent,
    glow,
    androidOverlineStyle: {
      backgroundColor: accent,
      boxShadow: `0 0 10px ${rgba(glow, 0.65)}`,
    },
    androidIconGlowStyle: {
      boxShadow: `0 0 8px ${rgba(glow, 0.22)}`,
    },
    androidActiveLabelStyle: { color: accent },
  };
}

/**
 * The phone's destinations. Expo Router strips `href` before passing options to
 * a custom bar, so hidden routes need an explicit allowlist, and Requests is
 * shown only when `requestsTabVisibleAtom` says so (never on tvOS, never for a
 * kid profile). Icons are the TV rail's; the Library hub (phone only) uses its
 * folder. The bar keeps the navigator's route order.
 */
const TABS: Record<string, TabDesign> = {
  "(home)": makeTabDesign("home", sectionAccent("home")),
  "(search)": makeTabDesign("search", sectionAccent("search")),
  "(favorites)": makeTabDesign("favorites", sectionAccent("watchlist")),
  "(requests)": makeTabDesign("requests", sectionAccent("requests")),
  "(libraries)": makeTabDesign("collections", sectionAccent("library")),
};

const TAB_TIMING_KIND: Record<string, NavTimingKind> = {
  "(home)": "home",
  "(search)": "search",
  "(favorites)": "favorites",
  "(requests)": "requests",
  "(libraries)": "libraries",
};

const IS_IOS = Platform.OS === "ios";

const AndroidTabArtwork = memo(function AndroidTabArtwork({
  tab,
  focused,
  label,
  badge,
}: {
  tab: TabDesign;
  focused: boolean;
  label: string;
  /** "3" or "9+": unread ready requests (Requests tab only). */
  badge?: string | null;
}) {
  return (
    <>
      {focused ? (
        <View
          pointerEvents='none'
          style={[styles.overline, tab.androidOverlineStyle]}
        />
      ) : null}
      <View pointerEvents='none' style={styles.artwork}>
        <View
          style={[
            styles.icon,
            styles.iconCenter,
            focused ? tab.androidIconGlowStyle : null,
          ]}
        >
          <NavIcon name={tab.icon} color={tab.glow} size={24} />
          {tab.icon === "home" && <ChristmasHat />}
          {badge ? (
            <View style={[styles.badge, { backgroundColor: tab.accent }]}>
              <Text allowFontScaling={false} style={styles.badgeText}>
                {badge}
              </Text>
            </View>
          ) : null}
        </View>
        <RNText
          allowFontScaling={false}
          numberOfLines={1}
          style={[
            Type.overline,
            styles.label,
            focused ? tab.androidActiveLabelStyle : LABEL_REST_STYLE,
          ]}
        >
          {label}
        </RNText>
      </View>
    </>
  );
});

const TabArtwork = memo(function TabArtwork({
  tab,
  focused,
  reduceMotion,
  label,
  badge,
}: {
  tab: TabDesign;
  focused: boolean;
  reduceMotion: boolean;
  label: string;
  /** "3" or "9+": unread ready requests (Requests tab only). */
  badge?: string | null;
}) {
  const selection = useSharedValue(focused ? 1 : 0);
  useEffect(() => {
    selection.value =
      IS_IOS && !reduceMotion
        ? withTiming(focused ? 1 : 0, {
            duration: 120,
            easing: Easing.inOut(Easing.ease),
          })
        : focused
          ? 1
          : 0;
  }, [focused, reduceMotion, selection]);
  const activeStyle = useAnimatedStyle(() => ({ opacity: selection.value }));
  const idleStyle = useAnimatedStyle(() => ({ opacity: 1 - selection.value }));
  const labelStyle = useAnimatedStyle(() => ({
    color: interpolateColor(selection.value, [0, 1], [LABEL_REST, tab.accent]),
  }));

  // As on the TV rail, the glyph is always in the section's glow colour;
  // the selected tab adds a glow behind it.
  const glow = glowOf(tab.accent);
  const icon = () => <NavIcon name={tab.icon} color={glow} size={24} />;

  return (
    <>
      <Animated.View
        pointerEvents='none'
        style={[
          styles.overline,
          {
            backgroundColor: tab.accent,
            boxShadow: `0 0 10px ${rgba(glow, IS_IOS ? 0.55 : 0.65)}`,
          },
          activeStyle,
        ]}
      />
      <View pointerEvents='none' style={styles.artwork}>
        <View style={styles.icon}>
          {/* Keep both iOS rasters resident to avoid a blank frame on selection. */}
          <Animated.View style={[styles.iconLayer, idleStyle]}>
            {icon()}
          </Animated.View>
          <Animated.View
            shouldRasterizeIOS
            style={[
              styles.iconLayer,
              IS_IOS
                ? {
                    shadowColor: glow,
                    shadowOpacity: 0.85,
                    shadowRadius: 3.5,
                    shadowOffset: { width: 0, height: 0 },
                  }
                : { boxShadow: `0 0 8px ${rgba(glow, 0.22)}` },
              activeStyle,
            ]}
          >
            {icon()}
          </Animated.View>
          {tab.icon === "home" && <ChristmasHat />}
          {badge ? (
            <View style={[styles.badge, { backgroundColor: tab.accent }]}>
              <Text allowFontScaling={false} style={styles.badgeText}>
                {badge}
              </Text>
            </View>
          ) : null}
        </View>
        <Animated.Text
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit={IS_IOS}
          minimumFontScale={0.85}
          style={[Type.overline, styles.label, labelStyle]}
        >
          {label}
        </Animated.Text>
      </View>
    </>
  );
});

/** WeaselTV's dock: fixed type, neutral idle tabs and a per-item neon overline. */
export const NeonTabBar: React.FC<BottomTabBarProps> = ({
  state,
  descriptors,
  navigation,
}) => {
  const insets = useSafeAreaInsets();
  const layout = useNeonTabBarLayout();
  const { t } = useTranslation();
  const store = useStore();
  const queryClient = useQueryClient();
  const requestsVisible = useAtomValue(requestsTabVisibleAtom);
  const requestsBadge = badgeLabel(useAtomValue(requestBadgeCountAtom));
  const [reduceMotion, setReduceMotion] = useState(true);
  const [tooltipKey, setTooltipKey] = useState<string | null>(null);

  // Non-scrolling tab bar has delayPressIn=0, so onPressIn gives 70–130 ms of
  // free lead time to prefetch tab data or warm MMKV search index before push.
  const handleTabPressIn = useCallback(
    (routeName: string, focused: boolean) => {
      if (focused || Platform.isTV) return;
      const api = store.get(apiAtom);
      const user = store.get(userAtom);
      if (!api || !user?.Id) return;

      if (routeName === "(search)") {
        if (!isPhoneKid(user) && user.Policy?.MaxParentalRating == null) {
          const owner = titleIndexOwner(api, user);
          if (owner && !getWarmTitleIndex(owner)) {
            InteractionManager.runAfterInteractions(() => {
              warmTitleIndexInMemory(owner);
            });
          }
        }
        return;
      }

      if (!onlineManager.isOnline()) return;

      if (routeName === "(favorites)") {
        void queryClient.prefetchInfiniteQuery(
          watchlistGridQueryOptions({
            api,
            userId: user.Id,
            server: user.ServerId || api.basePath,
          }),
        );
        return;
      }

      if (routeName === "(libraries)") {
        const viewsQuery = userViewsQuery(api, user.Id);
        void queryClient.prefetchQuery(viewsQuery);
        const settings = store.get(effectiveSettingsAtom);
        const showStats = settings.libraryOptions?.showStats !== false;
        if (showStats) {
          const cachedViews = queryClient.getQueryData<BaseItemDto[] | null>(
            viewsQuery.queryKey,
          );
          if (cachedViews?.length) {
            const hiddenLibraries = settings.hiddenLibraries;
            for (const lib of cachedViews) {
              if (!lib.Id) continue;
              if (hiddenLibraries?.includes(lib.Id)) continue;
              if (
                lib.CollectionType === "books" ||
                lib.CollectionType === "music"
              ) {
                continue;
              }
              void queryClient.prefetchQuery(
                libraryCountQueryOptions(api, user.Id, lib),
              );
            }
          }
        }
        return;
      }

      if (
        routeName === "(requests)" &&
        !isPhoneKid(user) &&
        store.get(requestsTabVisibleAtom)
      ) {
        wakeRequestSyncIfStale();
      }
    },
    [queryClient, store],
  );

  useEffect(() => {
    if (!tooltipKey) return;
    const timeout = setTimeout(() => setTooltipKey(null), 1500);
    return () => clearTimeout(timeout);
  }, [tooltipKey]);

  useEffect(() => {
    if (!IS_IOS) return;
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduceMotion,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  const routes = state.routes.filter(
    (route) =>
      route.name in TABS && (route.name !== "(requests)" || requestsVisible),
  );
  const activeKey = state.routes[state.index]?.key;
  if (!routes.some((route) => route.key === activeKey)) return null;

  return (
    <View
      style={[
        styles.bar,
        {
          paddingBottom: insets.bottom,
          paddingLeft: Math.max(insets.left, layout.horizontalPadding),
          paddingRight: Math.max(insets.right, layout.horizontalPadding),
        },
      ]}
    >
      <View pointerEvents='none' style={styles.topRule} />
      <View style={{ flexDirection: "row", height: layout.height }}>
        {routes.map((route) => {
          const { options } = descriptors[route.key];
          const focused = route.key === activeKey;
          const label =
            typeof options.title === "string" ? options.title : route.name;
          const badge = route.name === "(requests)" ? requestsBadge : null;
          return (
            <Pressable
              key={route.key}
              accessibilityRole='tab'
              accessibilityState={{ selected: focused }}
              accessibilityLabel={
                options.tabBarAccessibilityLabel ??
                (badge
                  ? t("request_status.a11y.tab_with_unread", {
                      label,
                      count: badge,
                    })
                  : label)
              }
              accessibilityShowsLargeContentViewer={IS_IOS}
              accessibilityLargeContentTitle={label}
              testID={options.tabBarButtonTestID}
              onPressIn={() => handleTabPressIn(route.name, focused)}
              onPress={() => {
                const event = navigation.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (event.defaultPrevented) return;
                setTooltipKey(null);
                if (IS_IOS) {
                  void Haptics.impactAsync(
                    Haptics.ImpactFeedbackStyle.Soft,
                  ).catch(() => {});
                }
                if (!focused) {
                  const timingKind = TAB_TIMING_KIND[route.name];
                  if (timingKind) markNavStart(timingKind, "tab");
                  navigation.navigate(route.name, route.params);
                }
              }}
              onLongPress={() => {
                navigation.emit({ type: "tabLongPress", target: route.key });
                if (Platform.OS === "android") {
                  setTooltipKey(route.key);
                }
              }}
              style={styles.item}
            >
              {tooltipKey === route.key ? (
                <View pointerEvents='none' style={styles.tooltip}>
                  <Text variant='body'>{label}</Text>
                </View>
              ) : null}
              {IS_IOS ? (
                <TabArtwork
                  tab={TABS[route.name]}
                  focused={focused}
                  reduceMotion={reduceMotion}
                  label={label}
                  badge={badge}
                />
              ) : (
                <AndroidTabArtwork
                  tab={TABS[route.name]}
                  focused={focused}
                  label={label}
                  badge={badge}
                />
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: { backgroundColor: NeonBoard.stage },
  topRule: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: NeonBoard.line2,
  },
  item: { flex: 1, alignItems: "center", justifyContent: "center" },
  overline: { position: "absolute", top: 0, left: 8, right: 8, height: 2 },
  artwork: {
    alignItems: "center",
    gap: 5,
    maxWidth: "100%",
    paddingHorizontal: 4,
    paddingTop: IS_IOS ? 0 : 6,
    paddingBottom: IS_IOS ? 0 : 4,
  },
  icon: { width: 28, height: IS_IOS ? 26 : 24 },
  iconCenter: {
    alignItems: "center",
    justifyContent: "center",
  },
  iconLayer: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  tooltip: {
    position: "absolute",
    bottom: "100%",
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 4,
    backgroundColor: NeonBoard.card2,
  },
  label: { textAlign: "center", includeFontPadding: false },
  badge: {
    position: "absolute",
    top: -4,
    right: -10,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: "700",
    color: NeonBoard.stage,
    includeFontPadding: false,
  },
});
