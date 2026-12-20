import { Stack } from "expo-router";
import { useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { HeaderIcon } from "@/components/common/HeaderIcon";
import { NeonHeader } from "@/components/common/NeonHeader";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import {
  nestedTabPageScreenOptions,
  stackScreenListeners,
  stackScreenOptions,
} from "@/components/stacks/NestedTabPageStack";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { ItemNavigationProvider } from "@/providers/ItemNavigationProvider";
import {
  pluginSettingsAtom,
  useSetting,
  useSettingsActions,
} from "@/utils/atoms/settings";

// Deep entries into this tab — the home "See All" button, or tapping a library /
// playlist row from another tab (see `itemRouter` in TouchableItemRouter) — push a
// fully qualified `(libraries)` path from outside the tab. Without an anchor the
// tab's stack is built as just [detail]: there is nothing to pop to, so the screen
// has no back button and the tab stays pinned to that library, because pop-to-top
// on a single-route stack does nothing. Anchoring the group to `index` seeds the
// library list underneath, and the native stack renders its own back button.
//
// TV is excluded on purpose: its "See All" flow deliberately collapses the stack
// back to [detail] and intercepts Back itself — see [libraryId].tsx.
export const unstable_settings = Platform.isTV ? {} : { anchor: "index" };

const libraryOptionsLockedAtom = selectAtom(
  pluginSettingsAtom,
  (plugin) => plugin?.libraryOptions?.locked === true,
);

const MORE_TRIGGER = (
  <View
    style={{
      height: Sizes.iconButton,
      width: Sizes.iconButton,
      alignItems: "center",
      justifyContent: "center",
    }}
  >
    <HeaderIcon name='more' size={22} tintColor={NeonBoard.mid} />
  </View>
);

const LibraryOptionsHeaderButton = memo(function LibraryOptionsHeaderButton() {
  const libraryOptions = useSetting("libraryOptions");
  const locked = useAtomValue(libraryOptionsLockedAtom);
  const { updateSettings } = useSettingsActions();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const { t } = useTranslation();

  // Reset dropdown state when component unmounts or navigates away
  useEffect(() => {
    return () => {
      setDropdownOpen(false);
    };
  }, []);

  const handleDisplayRow = useCallback(() => {
    updateSettings({
      libraryOptions: {
        ...libraryOptions,
        display: "row",
      },
    });
  }, [libraryOptions, updateSettings]);

  const handleDisplayList = useCallback(() => {
    updateSettings({
      libraryOptions: {
        ...libraryOptions,
        display: "list",
      },
    });
  }, [libraryOptions, updateSettings]);

  const handleImageStylePoster = useCallback(() => {
    updateSettings({
      libraryOptions: {
        ...libraryOptions,
        imageStyle: "poster",
      },
    });
  }, [libraryOptions, updateSettings]);

  const handleImageStyleCover = useCallback(() => {
    updateSettings({
      libraryOptions: {
        ...libraryOptions,
        imageStyle: "cover",
      },
    });
  }, [libraryOptions, updateSettings]);

  const handleToggleTitles = useCallback(() => {
    updateSettings({
      libraryOptions: {
        ...libraryOptions,
        showTitles: !libraryOptions.showTitles,
      },
    });
  }, [libraryOptions, updateSettings]);

  const handleToggleStats = useCallback(() => {
    updateSettings({
      libraryOptions: {
        ...libraryOptions,
        showStats: !libraryOptions.showStats,
      },
    });
  }, [libraryOptions, updateSettings]);

  const getDropdownGroups = useCallback(
    () => [
      {
        title: t("library.options.display"),
        options: [
          {
            type: "radio" as const,
            label: t("library.options.row"),
            value: "row",
            selected: libraryOptions.display === "row",
            onPress: handleDisplayRow,
          },
          {
            type: "radio" as const,
            label: t("library.options.list"),
            value: "list",
            selected: libraryOptions.display === "list",
            onPress: handleDisplayList,
          },
        ],
      },
      {
        title: t("library.options.image_style"),
        options: [
          {
            type: "radio" as const,
            label: t("library.options.poster"),
            value: "poster",
            selected: libraryOptions.imageStyle === "poster",
            onPress: handleImageStylePoster,
          },
          {
            type: "radio" as const,
            label: t("library.options.cover"),
            value: "cover",
            selected: libraryOptions.imageStyle === "cover",
            onPress: handleImageStyleCover,
          },
        ],
      },
      {
        title: "Options",
        options: [
          {
            type: "toggle" as const,
            label: t("library.options.show_titles"),
            value: libraryOptions.showTitles,
            onToggle: handleToggleTitles,
            disabled: libraryOptions.imageStyle === "poster",
          },
          {
            type: "toggle" as const,
            label: t("library.options.show_stats"),
            value: libraryOptions.showStats,
            onToggle: handleToggleStats,
          },
        ],
      },
    ],
    [
      t,
      libraryOptions,
      handleDisplayRow,
      handleDisplayList,
      handleImageStylePoster,
      handleImageStyleCover,
      handleToggleTitles,
      handleToggleStats,
    ],
  );

  if (locked || !libraryOptions) return null;

  return (
    <PlatformDropdown
      open={dropdownOpen}
      onOpenChange={setDropdownOpen}
      trigger={MORE_TRIGGER}
      title={t("library.options.display")}
      getGroups={getDropdownGroups}
    />
  );
});

const INDEX_HEADER = () => (
  <NeonHeader right={<LibraryOptionsHeaderButton />} />
);

const LIBRARY_DETAIL_OPTIONS = {
  title: "",
  headerShown: !Platform.isTV,
  header: ({ navigation }: any) => (
    <NeonHeader
      onBack={navigation.canGoBack() ? navigation.goBack : undefined}
      downloads={false}
    />
  ),
};

const COLLECTION_OPTIONS = {
  title: "",
  headerShown: !Platform.isTV,
  headerBlurEffect: "none" as const,
  headerTransparent: false,
  headerShadowVisible: false,
};

const NESTED_TAB_SCREENS = Object.entries(nestedTabPageScreenOptions);

export default function IndexLayout() {
  return (
    <ItemNavigationProvider origin='(libraries)'>
      <TabStack />
    </ItemNavigationProvider>
  );
}

function TabStack() {
  const { t } = useTranslation();

  const indexOptions = useMemo(
    () => ({
      title: t("tabs.library"),
      headerShown: !Platform.isTV,
      header: INDEX_HEADER,
    }),
    [t],
  );

  return (
    <Stack
      screenOptions={stackScreenOptions}
      screenListeners={stackScreenListeners}
    >
      <Stack.Screen name='index' options={indexOptions} />
      <Stack.Screen name='[libraryId]' options={LIBRARY_DETAIL_OPTIONS} />
      {NESTED_TAB_SCREENS.map(([name, options]) => (
        <Stack.Screen key={name} name={name} options={options} />
      ))}
      <Stack.Screen
        name='collections/[collectionId]'
        options={COLLECTION_OPTIONS}
      />
    </Stack>
  );
}
