import { afterEach, describe, expect, test } from "bun:test";
import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  UserDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import { onlineManager, QueryClient } from "@tanstack/react-query";
import axios from "axios";
import { installKidContentGuard } from "./jellyfin/kidContentGuard";
import {
  fetchPersonDetail,
  fetchPersonFilmographyPage,
  PERSON_FILMOGRAPHY_PAGE_SIZE,
  prefetchBatchItemDetails,
  prefetchBatchPersonDetails,
  prefetchItemRoute,
  regularCollectionPage0QueryOptions,
} from "./prefetchItemRoute";
import {
  DETAIL_ITEM_FIELDS,
  itemDetailQueryKey,
} from "./query/reusableItemMetadata";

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

function recordingApi(
  handler: (url: string, config?: any) => Promise<{ data: any }>,
) {
  const calls: string[] = [];
  const api = {
    basePath: "https://media.theweasel.tv",
    accessToken: "tok",
    authorizationHeader: 'MediaBrowser Token="tok"',
    deviceInfo: { id: "dev" },
    configuration: { basePath: "https://media.theweasel.tv" },
    getUri: (path: string) => `https://media.theweasel.tv${path}`,
    axiosInstance: {
      defaults: {},
      request: async (config: any) => {
        const url = String(config?.url ?? "");
        calls.push(url);
        return handler(url, config);
      },
      get: async (url: string, config?: any) => {
        calls.push(url);
        return handler(url, config);
      },
    },
  } as unknown as Api;
  return { api, calls };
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
      {
        Id: "lib-1",
        Name: "Movies",
        Type: "CollectionFolder",
        CollectionType: "movies",
      },
      { isTV: false },
    );
    expect(prefetched.map((p) => p.key)).toEqual([
      ["library-recommended", "lib-1", "u-adult", "released"],
      ["library-recommended", "lib-1", "u-adult", "added"],
    ]);
  });

  test("prefetches grid (not recommended) for Stand Up Comedy and Playlist", () => {
    const { client: c1, prefetched: p1 } = spyClient();
    prefetchItemRoute(
      c1,
      fakeApi,
      adultUser,
      {
        Id: "lib-standup",
        Name: "Stand Up Comedy",
        Type: "CollectionFolder",
        CollectionType: "movies",
      },
      { isTV: false, screenWidth: 390 },
    );
    expect(p1.length).toBe(1);
    expect(p1[0].key[0]).toBe("library-items");
    expect(p1[0].key[1]).toBe("lib-standup");

    const { client: c2, prefetched: p2 } = spyClient();
    prefetchItemRoute(
      c2,
      fakeApi,
      adultUser,
      { Id: "pl-1", Name: "Favorites", Type: "Playlist" },
      { isTV: false, screenWidth: 390 },
    );
    expect(p2.length).toBe(1);
    expect(p2[0].key[0]).toBe("library-items");
    expect(p2[0].key[1]).toBe("pl-1");
  });

  test("prefetches all-collections for boxsets CollectionFolder", () => {
    const { client, prefetched } = spyClient();
    prefetchItemRoute(
      client,
      fakeApi,
      adultUser,
      {
        Id: "lib-boxsets",
        Name: "Collections",
        Type: "CollectionFolder",
        CollectionType: "boxsets",
      },
      { isTV: false },
    );
    expect(prefetched.length).toBe(1);
    expect(prefetched[0].key.slice(0, 3)).toEqual([
      "library-items",
      "lib-boxsets",
      "all-collections",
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
    // Streaming BoxSet and CollectionFolder are never prefetched for kids
    const { client: c2, prefetched: p2 } = spyClient();
    prefetchItemRoute(
      c2,
      fakeApi,
      kidUser,
      { Id: "nf", Type: "BoxSet", Tags: ["WeaselPlex Streaming"] },
      { isTV: false },
    );
    prefetchItemRoute(
      c2,
      fakeApi,
      kidUser,
      {
        Id: "lib-1",
        Name: "Movies",
        Type: "CollectionFolder",
        CollectionType: "movies",
      },
      { isTV: false },
    );
    expect(p2).toEqual([]);
  });
});

describe("fetchPersonDetail & fetchPersonFilmographyPage", () => {
  test("fetchPersonDetail requests slim Overview-only item without total count", async () => {
    const { api, calls } = recordingApi(async () => ({
      data: { Items: [{ Id: "p1", Name: "Actor", Overview: "Bio" }] },
    }));

    const person = await fetchPersonDetail(api, "u-adult", "p1");
    expect(person).toEqual({ Id: "p1", Name: "Actor", Overview: "Bio" });
    expect(calls.length).toBe(1);
    const url = new URL(calls[0]);
    expect(url.searchParams.get("ids")).toBe("p1");
    expect(url.searchParams.get("fields")).toBe("Overview");
    expect(url.searchParams.get("enableTotalRecordCount")).toBe("false");
    expect(url.searchParams.get("imageTypeLimit")).toBe("1");
    expect(url.searchParams.getAll("enableImageTypes")).toEqual([
      "Primary",
      "Backdrop",
    ]);
  });

  test("fetchPersonFilmographyPage uses limit+1 with synthetic TotalRecordCount", async () => {
    const page0Raw = Array.from(
      { length: PERSON_FILMOGRAPHY_PAGE_SIZE + 1 },
      (_, idx) => ({ Id: `m-${idx}`, Name: `Movie ${idx}` }),
    );
    const { api: apiMore, calls: callsMore } = recordingApi(async () => ({
      data: { Items: page0Raw },
    }));

    const page0 = await fetchPersonFilmographyPage(apiMore, "u-adult", "p1", 0);
    expect(page0?.Items?.length).toBe(PERSON_FILMOGRAPHY_PAGE_SIZE);
    expect(page0?.TotalRecordCount).toBe(PERSON_FILMOGRAPHY_PAGE_SIZE + 1);
    const url = new URL(callsMore[0]);
    expect(url.searchParams.get("limit")).toBe(
      String(PERSON_FILMOGRAPHY_PAGE_SIZE + 1),
    );
    expect(url.searchParams.get("enableTotalRecordCount")).toBe("false");

    const { api: apiLast } = recordingApi(async () => ({
      data: {
        Items: [
          { Id: "m-16", Name: "Last 1" },
          { Id: "m-17", Name: "Last 2" },
        ],
      },
    }));
    const page1 = await fetchPersonFilmographyPage(
      apiLast,
      "u-adult",
      "p1",
      16,
    );
    expect(page1?.Items?.length).toBe(2);
    expect(page1?.TotalRecordCount).toBe(18);
  });
});

describe("prefetchBatchItemDetails", () => {
  test("issues ONE batched /Items request and populates every itemDetailQueryKey", async () => {
    const { api, calls } = recordingApi(async () => ({
      data: {
        Items: [
          { Id: "m-1", Name: "Movie 1" },
          { Id: "e-1", Name: "Episode 1" },
        ],
      },
    }));
    const client = new QueryClient();

    await prefetchBatchItemDetails(client, api, "u-adult", [
      "m-1",
      "m1",
      "e-1",
    ]);

    expect(calls.length).toBe(1);
    const url = new URL(calls[0]);
    expect(url.searchParams.getAll("ids")).toEqual(["m-1", "e-1"]);
    expect(url.searchParams.get("enableTotalRecordCount")).toBe("false");
    expect(
      client.getQueryData(itemDetailQueryKey("m-1", DETAIL_ITEM_FIELDS)),
    ).toEqual({ Id: "m-1", Name: "Movie 1" });
    expect(
      client.getQueryData(itemDetailQueryKey("e-1", DETAIL_ITEM_FIELDS)),
    ).toEqual({ Id: "e-1", Name: "Episode 1" });
  });

  test("skips already-fresh entries and uses single fetch when 1 ID remains", async () => {
    const { api, calls } = recordingApi(async () => ({
      data: { Items: [{ Id: "m-2", Name: "Movie 2" }] },
    }));
    const client = new QueryClient();
    client.setQueryData(itemDetailQueryKey("m-1", DETAIL_ITEM_FIELDS), {
      Id: "m-1",
      Name: "Cached",
    });

    await prefetchBatchItemDetails(client, api, "u-adult", ["m-1", "m-2"]);

    expect(calls.length).toBe(1);
    const url = new URL(calls[0]);
    expect(url.searchParams.get("ids")).toBe("m-2");
    expect(
      client.getQueryData(itemDetailQueryKey("m-2", DETAIL_ITEM_FIELDS)),
    ).toEqual({ Id: "m-2", Name: "Movie 2" });
  });

  test("falls back to single fetch when batch omits an ID", async () => {
    const { api, calls } = recordingApi(async (url) => {
      const ids = new URL(url).searchParams.getAll("ids");
      if (ids.length > 1) {
        return { data: { Items: [{ Id: "m-1", Name: "Movie 1" }] } };
      }
      return { data: { Items: [{ Id: ids[0], Name: `Fallback ${ids[0]}` }] } };
    });
    const client = new QueryClient();

    await prefetchBatchItemDetails(client, api, "u-adult", ["m-1", "m-2"]);

    expect(calls.length).toBe(2);
    expect(
      client.getQueryData(itemDetailQueryKey("m-1", DETAIL_ITEM_FIELDS)),
    ).toEqual({ Id: "m-1", Name: "Movie 1" });
    expect(
      client.getQueryData(itemDetailQueryKey("m-2", DETAIL_ITEM_FIELDS)),
    ).toEqual({ Id: "m-2", Name: "Fallback m-2" });
  });

  test("no-ops when offline or when api is kid-content-filtered", async () => {
    const { api, calls } = recordingApi(async () => ({ data: { Items: [] } }));
    const client = new QueryClient();

    onlineManager.setOnline(false);
    await prefetchBatchItemDetails(client, api, "u-adult", ["m-1", "m-2"]);
    expect(calls.length).toBe(0);

    onlineManager.setOnline(true);
    const guardedAxios = axios.create();
    const kidApi = {
      basePath: "https://media.theweasel.tv",
      accessToken: "tok",
      authorizationHeader: 'MediaBrowser Token="tok"',
      deviceInfo: { id: "dev" },
      getUri: (p: string) => `https://media.theweasel.tv${p}`,
      axiosInstance: guardedAxios,
    } as unknown as Api;
    installKidContentGuard(kidApi, axios.create(), 5);
    await prefetchBatchItemDetails(client, kidApi, "u-kid", ["m-1", "m-2"]);
    expect(
      client.getQueryData(itemDetailQueryKey("m-1", DETAIL_ITEM_FIELDS)),
    ).toBeUndefined();
  });
});

describe("prefetchBatchPersonDetails", () => {
  test("issues ONE batched slim /Items request and populates each person cache key", async () => {
    const { api, calls } = recordingApi(async () => ({
      data: {
        Items: [
          { Id: "p-1", Name: "Actor 1", Overview: "Bio 1" },
          { Id: "p-2", Name: "Actor 2", Overview: "Bio 2" },
          { Id: "p-3", Name: "Actor 3", Overview: "Bio 3" },
        ],
      },
    }));
    const client = new QueryClient();

    await prefetchBatchPersonDetails(client, api, "u-adult", [
      "p-1",
      "p-2",
      "p-3",
    ]);

    expect(calls.length).toBe(1);
    const url = new URL(calls[0]);
    expect(url.searchParams.getAll("ids")).toEqual(["p-1", "p-2", "p-3"]);
    expect(url.searchParams.get("fields")).toBe("Overview");
    expect(url.searchParams.get("enableTotalRecordCount")).toBe("false");
    expect(
      client.getQueryData([
        "item",
        "p-1",
        "https://media.theweasel.tv",
        "u-adult",
      ]),
    ).toEqual({ Id: "p-1", Name: "Actor 1", Overview: "Bio 1" });
    expect(
      client.getQueryData([
        "item",
        "p-3",
        "https://media.theweasel.tv",
        "u-adult",
      ]),
    ).toEqual({ Id: "p-3", Name: "Actor 3", Overview: "Bio 3" });
  });
});

describe("regular BoxSet prefetch", () => {
  test("prefetches both collection metadata and page-0 collection-items for non-streaming BoxSet", async () => {
    const { api, calls } = recordingApi(async (url) => {
      if (url.includes("/Items/box-1")) {
        return {
          data: {
            Id: "box-1",
            Name: "007 Collection",
            Type: "BoxSet",
            DisplayOrder: "PremiereDate",
          },
        };
      }
      return {
        data: {
          Items: [{ Id: "m-007", Name: "Dr. No", Type: "Movie" }],
          TotalRecordCount: 1,
        },
      };
    });
    const client = new QueryClient();
    const boxSet: BaseItemDto = {
      Id: "box-1",
      Name: "007 Collection",
      Type: "BoxSet",
      DisplayOrder: "PremiereDate",
    };

    await prefetchItemRoute(client, api, { Id: "u-adult" }, boxSet, {
      isOffline: false,
      isTV: false,
    });

    expect(calls.length).toBe(2);
    expect(
      client.getQueryData([
        "collection",
        "https://media.theweasel.tv",
        "u-adult",
        "box-1",
      ]),
    ).toMatchObject({ Id: "box-1", Name: "007 Collection" });

    const page0Key = regularCollectionPage0QueryOptions(
      api,
      "u-adult",
      boxSet,
    ).queryKey;
    const cached = client.getQueryData<{
      pages: Array<{ Items?: BaseItemDto[] }>;
    }>(page0Key);
    expect(cached?.pages[0]?.Items?.[0]?.Id).toBe("m-007");
  });
});
