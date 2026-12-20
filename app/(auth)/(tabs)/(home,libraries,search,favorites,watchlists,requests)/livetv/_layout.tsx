import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { Slot, Stack, withLayoutContext } from "expo-router";
import {
  createMaterialTopTabNavigator,
  type MaterialTopTabNavigationEventMap,
  type MaterialTopTabNavigationOptions,
} from "expo-router/js-top-tabs";
import type {
  ParamListBase,
  TabNavigationState,
} from "expo-router/react-navigation";
import { useAtomValue } from "jotai";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { NeonHeader } from "@/components/common/NeonHeader";
import { PageHead } from "@/components/common/PageHead";
import { NeonBoard } from "@/constants/Colors";
import { FontFace } from "@/constants/neon";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { markNavStart } from "@/utils/navTiming";
import { liveTvChannelsQuery } from "@/utils/query/liveTv";

const { Navigator } = createMaterialTopTabNavigator();

export const Tab = withLayoutContext<
  MaterialTopTabNavigationOptions,
  typeof Navigator,
  TabNavigationState<ParamListBase>,
  MaterialTopTabNavigationEventMap
>(Navigator);

const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage } as const;
const TV_STACK_OPTIONS = { headerShown: false } as const;

const renderLiveTvHeader = ({
  navigation,
}: {
  navigation: { canGoBack: () => boolean; goBack: () => void };
}) => (
  <NeonHeader
    onBack={navigation.canGoBack() ? navigation.goBack : undefined}
    downloads={false}
  />
);

const TAB_SCREEN_OPTIONS: MaterialTopTabNavigationOptions = {
  tabBarBounces: true,
  tabBarLabelStyle: {
    ...FontFace.bodyBold,
    fontSize: 15,
    textTransform: "none",
  },
  tabBarItemStyle: { width: 132, height: 48 },
  tabBarStyle: {
    backgroundColor: NeonBoard.stage,
    borderBottomWidth: 1,
    borderBottomColor: NeonBoard.line,
    elevation: 0,
    shadowOpacity: 0,
  },
  tabBarActiveTintColor: NeonBoard.cyan,
  tabBarInactiveTintColor: NeonBoard.mid,
  animationEnabled: true,
  lazy: true,
  swipeEnabled: true,
  tabBarIndicatorStyle: {
    backgroundColor: NeonBoard.cyan,
    height: 2,
    boxShadow: `0 0 10px ${NeonBoard.cyan}`,
  },
  tabBarScrollEnabled: true,
};

const PROGRAMS_LISTENERS = {
  tabPress: () => markNavStart("livetv", "livetv"),
};
const GUIDE_LISTENERS = {
  tabPress: () => markNavStart("livetv-guide", "guide"),
};
const CHANNELS_LISTENERS = {
  tabPress: () => markNavStart("livetv-channels", "channels"),
};

const Layout = () => {
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const isOffline = useOfflineMode();
  const queryClient = useQueryClient();
  useSetPageAccent(Platform.isTV ? undefined : NeonBoard.cyan);

  // Prefetch the shared channel list as soon as LiveTV mounts on phone so
  // switching to Guide eliminates the 1st RTT of its waterfall and Channels
  // opens instantly from cache.
  useEffect(() => {
    if (
      Platform.isTV ||
      isOffline ||
      !api ||
      !user?.Id ||
      !onlineManager.isOnline()
    ) {
      return;
    }
    void queryClient.prefetchQuery(liveTvChannelsQuery(api, user.Id));
  }, [api, user?.Id, isOffline, queryClient]);

  const stackOptions = useMemo(
    () => ({
      title: t("live_tv.title"),
      header: renderLiveTvHeader,
    }),
    [t],
  );

  // On TV, skip the Material Top Tab Navigator and render children directly
  // The TV version handles its own tab navigation internally
  if (Platform.isTV) {
    return (
      <>
        <Stack.Screen options={TV_STACK_OPTIONS} />
        <Slot />
      </>
    );
  }

  return (
    <View style={STAGE_STYLE}>
      <Stack.Screen options={stackOptions} />
      <PageHead
        eyebrow={t("live_tv.title")}
        title={t("live_tv.title")}
        trailing={t("live_tv.today")}
        accent={NeonBoard.green}
      />
      <Tab
        initialRouteName='programs'
        keyboardDismissMode='none'
        screenOptions={TAB_SCREEN_OPTIONS}
      >
        <Tab.Screen name='programs' listeners={PROGRAMS_LISTENERS} />
        <Tab.Screen name='guide' listeners={GUIDE_LISTENERS} />
        <Tab.Screen name='channels' listeners={CHANNELS_LISTENERS} />
        <Tab.Screen name='recordings' />
      </Tab>
    </View>
  );
};

export default Layout;
