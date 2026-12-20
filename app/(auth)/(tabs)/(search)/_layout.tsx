import { Stack } from "expo-router";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import {
  commonScreenOptions,
  neonRootScreenOptions,
  nestedTabPageScreenOptions,
  stackScreenListeners,
  stackScreenOptions,
} from "@/components/stacks/NestedTabPageStack";
import { ItemNavigationProvider } from "@/providers/ItemNavigationProvider";

export default function SearchLayout() {
  return (
    <ItemNavigationProvider origin='(search)'>
      <TabStack />
    </ItemNavigationProvider>
  );
}

function TabStack() {
  const { t } = useTranslation();
  return (
    <Stack
      screenOptions={stackScreenOptions}
      screenListeners={stackScreenListeners}
    >
      <Stack.Screen
        name='index'
        options={{ ...neonRootScreenOptions, title: t("tabs.search") }}
      />
      {Object.entries(nestedTabPageScreenOptions).map(([name, options]) => (
        <Stack.Screen key={name} name={name} options={options} />
      ))}
      <Stack.Screen
        name='collections/[collectionId]'
        options={{
          title: "",
          headerShown: !Platform.isTV,
          headerBlurEffect: "none",
          headerTransparent: false,
          headerShadowVisible: false,
        }}
      />
      <Stack.Screen name='jellyseerr/page' options={commonScreenOptions} />
      <Stack.Screen
        name='jellyseerr/person/[personId]'
        options={commonScreenOptions}
      />
      <Stack.Screen
        name='jellyseerr/company/[companyId]'
        options={commonScreenOptions}
      />
      <Stack.Screen
        name='jellyseerr/genre/[genreId]'
        options={commonScreenOptions}
      />
    </Stack>
  );
}
