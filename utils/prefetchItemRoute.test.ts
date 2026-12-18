import { afterEach, describe, expect, test } from "bun:test";
import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  UserDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import { onlineManager, QueryClient } from "@tanstack/react-query";
import { prefetchItemRoute } from "./prefetchItemRoute";

const adultUser: UserDto = {
  Id: "u-adult",
  Policy: { MaxParentalRating: null },
};

const kidUser: UserDto = {
  Id: "u-kid",
  Policy: { MaxParentalRating: 5 },
};

const fakeApi = {
  basePath: "https://media.theweasel.tv",
  accessToken: "tok",
  deviceInfo: { id: "dev" },
  axiosInstance: {
    get: async () => ({ data: { Items: [] } }),
    request: async () => ({ data: { Items: [] } }),
  },
} as unknown as Api;

function spyClient() {
  const prefetched: { key: readonly unknown[]; gcTime?: number }[] = [];
  const client = new QueryClient();
  client.prefetchQuery = (async (opts: any) => {
    prefetched.push({ key: opts.queryKey, gcTime: opts.gcTime });
  }) as any;
  client.prefetchInfiniteQuery = (async (opts: any) => {
    prefetched.push({ key: opts.queryKey, gcTime: opts.gcTime });
  }) as any;
  return { client, prefetched };
}

afterEach(() => {
  onlineManager.setOnline(true);
});

describe("prefetchItemRoute", () => {
  test("no-ops when offline, TV, or offline network", () => {
    const { client, prefetched } = spyClient();
    const movie: BaseItemDto = { Id: "m1", Type: "Movie" };
    prefetchItemRoute(client, fakeApi, adultUser, movie, { isOffline: true });
    prefetchItemRoute(client, fakeApi, adultUser, movie, { isTV: true });
    onlineManager.setOnline(false);
    prefetchItemRoute(client, fakeApi, adultUser, movie, { isTV: false });
    expect(prefetched).toEqual([]);
  });

  test("prefetches Series detail, seasons, nextUp, and target season episodes in parallel", () => {
    const { client, prefetched } = spyClient();
    prefetchItemRoute(
      client,
      fakeApi,
      adultUser,
      { Id: "s1", Type: "Series" },
      { isTV: false, rememberedSeasonIndex: 3 },
    );
    expect(prefetched.map((p) => p.key)).toEqual([
      ["series", "s1", false, 0],
      ["seasons", "s1", false, 0],
      ["nextUp", "s1"],
      ["episodes", "s1", "season:3", false, 0],
    ]);
  });

  test("prefetches Season using direct seasonId alongside series & seasons", () => {
    const { client, prefetched } = spyClient();
    prefetchItemRoute(
      client,
      fakeApi,
      adultUser,
      { Id: "sea-4", Type: "Season", SeriesId: "s1", IndexNumber: 4 },
      { isTV: false },
    );
    expect(prefetched.map((p) => p.key)).toEqual([
      ["series", "s1", false, 0],
      ["seasons", "s1", false, 0],
      ["episodes", "s1", "sea-4", false, 0],
      ["nextUp", "s1"],
    ]);
  });

  test("prefetches Person detail and filmography in parallel", () => {
    const { client, prefetched } = spyClient();
    prefetchItemRoute(
      client,
      fakeApi,
      adultUser,
      { Id: "p1", Type: "Person" },
      { isTV: false },
    );
    expect(prefetched.map((p) => p.key)).toEqual([
      ["item", "p1", "https://media.theweasel.tv", "u-adult"],
      ["actor", "movies", "p1", "https://media.theweasel.tv", "u-adult"],
    ]);
  });

  test("prefetches Movies/TV Recommended rows on CollectionFolder tap", () => {
    const { client, prefetched } = spyClient();
    prefetchItemRoute(
      client,
      fakeApi,
      adultUser,
      { Id: "lib-1", Type: "CollectionFolder", CollectionType: "movies" },
      { isTV: false },
    );
    expect(prefetched.map((p) => p.key)).toEqual([
      ["library-recommended", "lib-1", "u-adult", "released"],
      ["library-recommended", "lib-1", "u-adult", "added"],
    ]);
  });

  test("kid profile only prefetches kid-scoped queries with gcTime: 0", () => {
    const { client, prefetched } = spyClient();
    prefetchItemRoute(
      client,
      fakeApi,
      kidUser,
      { Id: "sea-1", Type: "Season", SeriesId: "s1" },
      { isTV: false },
    );
    expect(prefetched.length).toBe(3);
    for (const entry of prefetched) {
      expect(entry.gcTime).toBe(0);
    }
    // Streaming BoxSet is never prefetched for kids
    const { client: c2, prefetched: p2 } = spyClient();
    prefetchItemRoute(
      c2,
      fakeApi,
      kidUser,
      { Id: "nf", Type: "BoxSet", Tags: ["WeaselPlex Streaming"] },
      { isTV: false },
    );
    expect(p2).toEqual([]);
  });
});
