import { beforeEach, expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { atom } from "jotai";
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import {
  seasonEpisodesQueryKey,
  seasonNumberEpisodesQueryKey,
} from "./query/seasonEpisodes";

const Box = ({ children }: { children?: ReactNode }) => children ?? null;
const Nothing = () => null;

mock.module("react-native", () => ({
  Linking: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  PixelRatio: { get: () => 3 },
  Platform: { OS: "ios", isTV: false },
  TouchableOpacity: Box,
  View: Box,
}));
mock.module("react-native-reanimated", () => ({
  default: {
    View: Box,
    createAnimatedComponent: (component: unknown) => component,
  },
  interpolate: () => 0,
  useAnimatedScrollHandler: () => () => {},
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: unknown) => ({ value }),
}));
mock.module("@shopify/flash-list", () => ({
  FlashList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) =>
    ListHeaderComponent,
}));
mock.module("expo-router", () => ({
  useIsFocused: () => true,
  useRouter: () => ({}),
}));
mock.module("react-native-mmkv", () => ({ createMMKV: () => ({}) }));
mock.module("expo-linear-gradient", () => ({ LinearGradient: Nothing }));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
mock.module("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
mock.module("@/components/common/FastIcon", () => ({ FastFeather: Nothing }));
mock.module("@/components/common/HeaderIcon", () => ({ HeaderIcon: Nothing }));
mock.module("@/components/common/LoadingLine", () => ({
  LoadingLine: Nothing,
}));
mock.module("@/components/common/NearScreen", () => ({
  NearScreenAnchor: Nothing,
  NearScreenProvider: Box,
  useNearScreenScroll: () => ({}),
}));
mock.module("@/components/common/NeonMenuSheet", () => ({
  NeonListMenu: Nothing,
}));
mock.module("@/components/common/SectionHeader", () => ({
  SectionHeader: Nothing,
}));
mock.module("@/components/common/Text", () => ({ Text: Nothing }));
mock.module("@/components/series/EpisodeRow", () => ({
  EpisodeRow: Nothing,
  getEpisodePillLabel: () => "",
}));
mock.module("@/hooks/usePlayMedia", () => ({ usePlayMedia: () => () => {} }));
mock.module("@/providers/DownloadProvider", () => ({
  downloadsRefreshAtom: atom(0),
  useDownloadActions: () => ({}),
}));
mock.module("@/providers/GlobalModalProvider", () => ({
  useGlobalModalActions: () => ({}),
}));
mock.module("@/providers/JellyfinProvider", () => ({
  apiAtom: atom({ basePath: "https://server.test" }),
  userAtom: atom({ Id: "user" }),
}));
mock.module("@/providers/OfflineModeProvider", () => ({
  useOfflineMode: () => false,
}));
mock.module("@/utils/atoms/seasonIndex", () => ({ seasonIndexAtom: atom({}) }));

/** The episodes each season-wide button would act on, if it is shown. */
let buttons: Record<string, (string | undefined)[]> = {};
const button =
  (name: string) =>
  ({ items }: { items: { Id?: string }[] }) => {
    buttons[name] = items.map((item) => item.Id);
    return null;
  };
mock.module("@/components/DownloadItem", () => ({
  DownloadItems: button("download"),
}));
mock.module("@/components/PlayedStatus", () => ({
  PlayedStatus: button("played"),
}));

const { SeasonPicker } = await import("@/components/series/SeasonPicker");

const episode = (Id: string, SeasonId: string) => ({
  Id,
  SeasonId,
  ParentIndexNumber: 1,
});
/** The show page with these answers from the server already in. */
function openShow(answers: { byNumber?: object[]; bySeason?: object[] }) {
  const client = new QueryClient();
  // Two seasons numbered 1, such as an original and its re-release
  client.setQueryData(
    ["seasons", "show", false, 0],
    [
      { Id: "season-a", IndexNumber: 1, Name: "Season 1" },
      { Id: "season-b", IndexNumber: 1, Name: "Season 1" },
    ],
  );
  if (answers.byNumber)
    client.setQueryData(
      seasonNumberEpisodesQueryKey("show", 1),
      answers.byNumber,
    );
  if (answers.bySeason)
    client.setQueryData(
      seasonEpisodesQueryKey("show", "season-a"),
      answers.bySeason,
    );
  renderToString(
    createElement(
      QueryClientProvider,
      { client },
      createElement(SeasonPicker, {
        item: { Id: "show" },
        headerImage: createElement(Nothing),
        pageHeader: null,
      }),
    ),
  );
}

beforeEach(() => {
  buttons = {};
});

test("season buttons wait while the list mixes two seasons", () => {
  const byNumber = [episode("a-1", "season-a"), episode("b-1", "season-b")];
  openShow({ byNumber });
  expect(buttons).toEqual({});

  openShow({ byNumber, bySeason: [byNumber[0]] });
  expect(buttons).toEqual({ download: ["a-1"], played: ["a-1"] });
});

test("season buttons wait while the list is another season's", () => {
  openShow({ byNumber: [episode("b-1", "season-b")] });
  expect(buttons).toEqual({});
});

test("season buttons show at once when the list is the chosen season's", () => {
  openShow({
    byNumber: [episode("a-1", "season-a"), episode("a-2", "season-a")],
  });
  expect(buttons).toEqual({ download: ["a-1", "a-2"], played: ["a-1", "a-2"] });
});
