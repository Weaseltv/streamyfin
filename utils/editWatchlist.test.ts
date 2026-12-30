import { beforeEach, expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { atom } from "jotai";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { WatchlistFormValues } from "@/components/watchlists/WatchlistForm";

const STATS = "https://stats.test";
const Nothing = () => null;
let sent: unknown[] = [];
let closed = 0;
/** The form as the screen last opened it, or undefined while it waits. */
let form:
  | {
      initialValues: WatchlistFormValues;
      onSubmit: (values: WatchlistFormValues) => Promise<void>;
    }
  | undefined;

mock.module("react-native", () => ({
  Linking: {},
  AppState: { addEventListener: () => ({ remove() {} }) },
  PixelRatio: { get: () => 3 },
  Platform: { OS: "ios", isTV: false },
  View: Nothing,
}));
mock.module("expo-router", () => ({
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ watchlistId: "7" }),
  useRouter: () => ({}),
}));
mock.module("react-native-mmkv", () => ({ createMMKV: () => ({}) }));
mock.module("expo-crypto", () => ({}));
mock.module("expo-secure-store", () => ({}));
mock.module("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
mock.module("@/components/common/LoadingLine", () => ({
  LoadingLine: Nothing,
}));
mock.module("@/components/common/Text", () => ({ Text: Nothing }));
mock.module("@/components/watchlists/WatchlistForm", () => ({
  WatchlistForm: (props: NonNullable<typeof form>) => {
    form = props;
    return null;
  },
}));
mock.module("@/hooks/useAppRouter", () => ({
  default: () => ({ back: () => closed++ }),
}));
mock.module("@/hooks/useDismissKeyboardOnLeave", () => ({
  useDismissKeyboardOnLeave: () => {},
}));
mock.module("@/hooks/useWatchlistMutations", () => ({
  useUpdateWatchlist: () => ({
    // What goes over the wire: JSON leaves out undefined fields
    mutateAsync: async (update: unknown) =>
      void sent.push(JSON.parse(JSON.stringify(update))),
  }),
}));
mock.module("@/providers/JellyfinProvider", () => ({
  apiAtom: atom({ accessToken: "token" }),
  userAtom: atom({ Id: "user", ServerId: "server" }),
}));
mock.module("@/utils/atoms/settings", () => ({
  useSetting: (key: string) =>
    key === "streamyStatsServerUrl" ? STATS : undefined,
}));

const { default: EditWatchlistScreen } = await import(
  "@/app/(auth)/(tabs)/(watchlists)/edit/[watchlistId]"
);
const { watchlistDetailQueryKey } = await import("@/hooks/useWatchlists");

const watchlist = {
  id: 7,
  userId: "user",
  name: "Movie night",
  description: "Fridays",
  isPublic: false,
  allowedItemType: "Movie",
  defaultSortOrder: "name",
};

/** Opens Edit with what the app already knows about the watchlist. */
function openEdit(known: { inList?: object; detail?: object }) {
  const client = new QueryClient();
  if (known.inList)
    client.setQueryData(
      ["streamystats", "watchlists", STATS, "user"],
      [known.inList],
    );
  if (known.detail)
    client.setQueryData(
      watchlistDetailQueryKey(7, undefined, STATS),
      known.detail,
    );
  renderToString(
    createElement(
      QueryClientProvider,
      { client },
      createElement(EditWatchlistScreen),
    ),
  );
}

beforeEach(() => {
  form = undefined;
  sent = [];
  closed = 0;
});

test("the form waits for the watchlist itself, not the copy in the list", () => {
  openEdit({ inList: watchlist });
  expect(form).toBeUndefined();

  openEdit({ inList: watchlist, detail: { ...watchlist, isPublic: true } });
  expect(form?.initialValues.isPublic).toBe(true);
});

test("saving a new name sends only the name", async () => {
  openEdit({ detail: watchlist });
  await form!.onSubmit({ ...form!.initialValues, name: " Film club " });
  expect(sent).toEqual([{ watchlistId: 7, data: { name: "Film club" } }]);
  expect(closed).toBe(1);
});

test("every changed setting is sent, an emptied description included", async () => {
  openEdit({ detail: watchlist });
  const values: WatchlistFormValues = {
    name: "Film club",
    description: "",
    isPublic: true,
    allowedItemType: null,
    defaultSortOrder: "custom",
  };
  await form!.onSubmit(values);
  expect(sent).toEqual([{ watchlistId: 7, data: values }]);
});

test("saving without a change sends nothing and closes the form", async () => {
  openEdit({ detail: watchlist });
  await form!.onSubmit({ ...form!.initialValues });
  expect(sent).toEqual([]);
  expect(closed).toBe(1);
});
