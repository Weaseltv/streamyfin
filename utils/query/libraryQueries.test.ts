import { afterEach, describe, expect, test } from "bun:test";
import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import {
  InfiniteQueryObserver,
  onlineManager,
  QueryClient,
} from "@tanstack/react-query";
import { Freshness } from "@/constants/queryFreshness";
import {
  allCollectionsQueryOptions,
  COLLECTIONS_FAST_FIELDS,
  COLLECTIONS_STALE_MS,
  deduplicatedSortBy,
  isRecommendedLibrary,
  libraryGridColumns,
  libraryGridPageSize,
  libraryGridQueryOptions,
  libraryRecommendedRowQueryOptions,
  nextLibraryGridPage,
  prefetchLibraryLanding,
  prioritizeLibrariesForWarm,
  resolveInitialMobileFilters,
  slimCollectionItem,
} from "./libraryQueries";

function mockApi(
  handler: (
    url: string,
    params: URLSearchParams,
  ) =>
    | Promise<{ Items: BaseItemDto[]; TotalRecordCount?: number }>
    | { Items: BaseItemDto[]; TotalRecordCount?: number },
): Api {
  return {
    basePath: "https://media.example.test",
    configuration: {
      basePath: "https://media.example.test",
      isJsonMime: () => true,
    },
    axiosInstance: {
      defaults: { baseURL: "" },
      request: async (config: { url?: string }) => {
        const parsed = new URL(config.url ?? "", "https://media.example.test");
        const data = await handler(parsed.pathname, parsed.searchParams);
        return { data };
      },
    },
  } as unknown as Api;
}

afterEach(() => {
  onlineManager.setOnline(true);
});

describe("isRecommendedLibrary", () => {
  test("matches [libraryId].tsx parity for Movies, TV Shows, Stand Up, Sports, and Collections", () => {
    expect(
      isRecommendedLibrary({ CollectionType: "movies", Name: "Movies" }),
    ).toBe(true);
    expect(
      isRecommendedLibrary({ CollectionType: "movies", Name: "4K Movies" }),
    ).toBe(true);
    expect(
      isRecommendedLibrary({ CollectionType: "tvshows", Name: "TV Shows" }),
    ).toBe(true);
    expect(
      isRecommendedLibrary({
        CollectionType: "movies",
        Name: "Stand Up Comedy",
      }),
    ).toBe(false);
    expect(
      isRecommendedLibrary({
        CollectionType: "movies",
        Name: "Stand-Up Comedy",
      }),
    ).toBe(false);
    expect(
      isRecommendedLibrary({ CollectionType: "movies", Name: "Sports" }),
    ).toBe(false);
    expect(
      isRecommendedLibrary({ CollectionType: "tvshows", Name: "UFC" }),
    ).toBe(false);
    expect(
      isRecommendedLibrary({ CollectionType: "movies", Name: "Boxing" }),
    ).toBe(false);
    expect(
      isRecommendedLibrary({ CollectionType: "boxsets", Name: "Collections" }),
    ).toBe(false);
    expect(
      isRecommendedLibrary({ CollectionType: "playlists", Name: "Playlists" }),
    ).toBe(false);
    expect(
      isRecommendedLibrary({ CollectionType: "livetv", Name: "Live TV" }),
    ).toBe(false);
    expect(isRecommendedLibrary(null)).toBe(false);
  });
});

describe("libraryGridColumns & libraryGridPageSize", () => {
  test("targets 24 items per page aligned to column count across phone and tablet widths", () => {
    expect(libraryGridColumns(390)).toBe(3);
    expect(libraryGridPageSize(390)).toBe(24);

    expect(libraryGridColumns(320)).toBe(2);
    expect(libraryGridPageSize(320)).toBe(24);

    expect(libraryGridColumns(600)).toBe(5);
    expect(libraryGridPageSize(600)).toBe(25);

    expect(libraryGridColumns(768)).toBe(6);
    expect(libraryGridPageSize(768)).toBe(24);
  });

  test("searches use whole-row pages of at least 100, as the server caps results at three pages", () => {
    for (const width of [320, 390, 600, 768]) {
      const size = libraryGridPageSize(width, true);
      expect(size).toBeGreaterThanOrEqual(100);
      expect(size % libraryGridColumns(width)).toBe(0);
    }
  });
});

describe("resolveInitialMobileFilters & deduplicatedSortBy", () => {
  test("uses defaults when no storage or URL params are provided", () => {
    expect(resolveInitialMobileFilters({ libraryId: "lib-1" })).toEqual({
      sortBy: ["SortName"],
      sortOrder: ["Ascending"],
      filterBy: [],
      selectedGenres: [],
      selectedYears: [],
      selectedTags: [],
    });
  });

  test("prefers URL params over saved storage preferences and ignores invalid values", () => {
    const store = new Map<string, string>([
      ["sortByPreference", JSON.stringify({ "lib-1": "DateCreated" })],
      ["sortOrderPreference", JSON.stringify({ "lib-1": "Descending" })],
      ["filterByPreference", JSON.stringify({ "lib-1": "IsUnplayed" })],
      ["genrePreference", JSON.stringify({ "lib-1": ["Comedy"] })],
      ["yearPreference", "not-json"],
      ["tagPreference", JSON.stringify({ "lib-1": ["classic"] })],
    ]);
    const prefStorage = { getString: (key: string) => store.get(key) };

    expect(
      resolveInitialMobileFilters(
        {
          libraryId: "lib-1",
          sortBy: "CommunityRating",
          sortOrder: "Bogus",
          filterBy: "IsFavorite",
        },
        prefStorage,
      ),
    ).toEqual({
      sortBy: ["CommunityRating"],
      sortOrder: ["Descending"],
      filterBy: ["IsFavorite"],
      selectedGenres: ["Comedy"],
      selectedYears: [],
      selectedTags: ["classic"],
    });
  });

  test("deduplicates SortName and ProductionYear tie-breakers", () => {
    expect(deduplicatedSortBy("SortName")).toEqual([
      "SortName",
      "ProductionYear",
    ]);
    expect(deduplicatedSortBy("ProductionYear")).toEqual([
      "ProductionYear",
      "SortName",
    ]);
    expect(deduplicatedSortBy("DateCreated")).toEqual([
      "DateCreated",
      "SortName",
      "ProductionYear",
    ]);
  });
});

describe("slimCollectionItem & allCollectionsQueryOptions", () => {
  test("slimCollectionItem keeps only fields needed by Collections grid and tapped-card stand-in", () => {
    const raw = {
      Id: "box-1",
      Name: "Netflix",
      SortName: "~01 Netflix",
      Type: "BoxSet",
      ProductionYear: 2026,
      PrimaryImageAspectRatio: 0.6667,
      ImageTags: { Primary: "tag-p" },
      BackdropImageTags: ["tag-b"],
      Tags: ["WeaselPlex Streaming", "WeaselPlex Group: Streaming Services"],
      DisplayOrder: "PremiereDate",
      UserData: { IsFavorite: true },
      ChildCount: 42,
      // Heavy unused fields that must be stripped
      ImageBlurHashes: { Primary: { "tag-p": "L6PZfSi_.AyE_3t7t7R**0o#DgR4" } },
      Overview: "A very long description that grid cards never display.",
      ServerId: "srv-1",
      LocationType: "FileSystem",
      ProviderIds: { Tmdb: "123" },
      Path: "/collections/netflix",
    } as BaseItemDto;

    expect(slimCollectionItem(raw)).toEqual({
      Id: "box-1",
      Name: "Netflix",
      SortName: "~01 Netflix",
      Type: "BoxSet",
      ProductionYear: 2026,
      PrimaryImageAspectRatio: 0.6667,
      ImageTags: { Primary: "tag-p" },
      BackdropImageTags: ["tag-b"],
      Tags: ["WeaselPlex Streaming", "WeaselPlex Group: Streaming Services"],
      DisplayOrder: "PremiereDate",
      UserData: { IsFavorite: true },
      ChildCount: 42,
    });
  });

  test("allCollectionsQueryOptions drops ChildCount and ProductionYear sort, normalizes sortOrder key, and slims items", async () => {
    const seen: URLSearchParams[] = [];
    const api = mockApi((_url, params) => {
      seen.push(params);
      return {
        Items: [
          {
            Id: "c1",
            Name: "Star Wars",
            SortName: "star wars",
            Type: "BoxSet",
            Tags: [],
            DisplayOrder: "PremiereDate",
            ImageTags: { Primary: "p1" },
            ImageBlurHashes: { Primary: { p1: "blur" } },
            Overview: "strip me",
          },
        ],
      };
    });

    const optsScalar = allCollectionsQueryOptions(
      api,
      "u1",
      "boxsets-lib",
      "Ascending",
    );
    const optsArray = allCollectionsQueryOptions(api, "u1", "boxsets-lib", [
      "Ascending",
    ]);

    expect(optsScalar.queryKey).toEqual([
      "library-items",
      "boxsets-lib",
      "all-collections",
      "https://media.example.test",
      "u1",
      ["Ascending"],
      "plain",
    ]);
    expect(optsArray.queryKey).toEqual(optsScalar.queryKey);
    expect(optsScalar.staleTime).toBe(COLLECTIONS_STALE_MS);
    expect(COLLECTIONS_FAST_FIELDS).not.toContain("ChildCount");

    const client = new QueryClient();
    const items = await client.fetchQuery(optsScalar);
    expect(seen).toHaveLength(1);
    expect(seen[0].getAll("sortBy")).toEqual(["SortName"]);
    expect(seen[0].getAll("sortOrder")).toEqual(["Ascending"]);
    expect(seen[0].getAll("fields")).toEqual([
      "PrimaryImageAspectRatio",
      "SortName",
      "Tags",
      "Settings",
    ]);
    expect(seen[0].getAll("enableImageTypes")).toEqual(["Primary"]);
    expect(seen[0].get("imageTypeLimit")).toBe("1");
    expect(seen[0].get("enableUserData")).toBe("false");
    expect(seen[0].get("enableTotalRecordCount")).toBe("false");
    expect(seen[0].get("recursive")).toBe("false");
    expect(items).toEqual([
      {
        Id: "c1",
        Name: "Star Wars",
        SortName: "star wars",
        Type: "BoxSet",
        Tags: [],
        DisplayOrder: "PremiereDate",
        ImageTags: { Primary: "p1" },
      },
    ]);
    client.clear();
  });
});

describe("libraryGridQueryOptions", () => {
  test("a jump fetches both sides of the landing page without gaps", async () => {
    const offsets: number[] = [];
    const api = mockApi((_, params) => {
      const start = Number(params.get("startIndex"));
      offsets.push(start);
      return {
        Items: [0, 1, 2, 3, 4]
          .slice(start, start + Number(params.get("limit")))
          .map((id) => ({ Id: String(id) })),
      };
    });
    const client = new QueryClient();
    const observer = new InfiniteQueryObserver(
      client,
      libraryGridQueryOptions({
        api,
        userId: "u1",
        libraryId: "lib",
        collectionType: "movies",
        jumpStart: 2,
        pageSize: 2,
      }),
    );
    await observer.refetch();
    await observer.fetchNextPage();
    const result = await observer.fetchPreviousPage();
    expect(offsets).toEqual([2, 4, 0]);
    expect(result.hasNextPage).toBe(false);
    expect(result.hasPreviousPage).toBe(false);
    expect(
      result.data?.pages.flatMap((p) => p?.Items?.map((item) => item.Id)),
    ).toEqual(["0", "1", "2", "3", "4"]);
    observer.destroy();
    client.clear();
  });

  test("uses exact 14-element key, skips the count when unfiltered, keeps it when filtered, and paginates with pageSize", async () => {
    const seen: URLSearchParams[] = [];
    const api = mockApi((_url, params) => {
      seen.push(params);
      const start = Number(params.get("startIndex") ?? 0);
      const limit = Number(params.get("limit") ?? 24);
      const remaining = Math.max(0, 30 - start);
      const count = Math.min(limit, remaining);
      return {
        Items: Array.from({ length: count }, (_, i) => ({
          Id: `item-${start + i}`,
        })),
        // As the server answers: the page's own length when not counting
        TotalRecordCount:
          params.get("enableTotalRecordCount") === "false" ? count : 30,
      };
    });

    const unfilteredOpts = libraryGridQueryOptions({
      api,
      userId: "u1",
      libraryId: "standup-1",
      collectionType: "movies",
      pageSize: 24,
    });
    expect(unfilteredOpts.queryKey).toEqual([
      "library-items",
      "standup-1",
      "https://media.example.test",
      "u1",
      [],
      [],
      [],
      ["SortName"],
      ["Ascending"],
      [],
      "",
      0,
      24,
      null,
    ]);
    expect(unfilteredOpts.staleTime).toBe(Freshness.catalog);

    const client = new QueryClient();
    const page0 = await client.fetchInfiniteQuery(unfilteredOpts);
    expect(seen[0].get("enableTotalRecordCount")).toBe("false");
    expect(seen[0].get("limit")).toBe("24");
    expect(page0.pages[0]?.Items).toHaveLength(24);
    // Continues past page 0 although the server calls its 24 titles the total
    expect(page0.pages[0]?.TotalRecordCount).toBe(24);
    expect(
      unfilteredOpts.getNextPageParam(page0.pages[0], page0.pages, 0, [0]),
    ).toBe(24);

    // The page saved on the phone carries that total too; it loads to the end
    const observer = new InfiniteQueryObserver(client, unfilteredOpts);
    expect(observer.getCurrentResult().hasNextPage).toBe(true);
    await observer.fetchNextPage();
    expect(observer.getCurrentResult().hasNextPage).toBe(false);
    expect(
      observer.getCurrentResult().data?.pages.flatMap((p) => p?.Items ?? []),
    ).toHaveLength(30);
    seen.length = 1;

    // Filtered grid keeps enableTotalRecordCount: true
    const filteredOpts = libraryGridQueryOptions({
      api,
      userId: "u1",
      libraryId: "standup-1",
      collectionType: "movies",
      selectedGenres: ["Comedy"],
      searchTerm: "dave",
      pageSize: 24,
    });
    await client.fetchInfiniteQuery(filteredOpts);
    expect(seen[1].get("enableTotalRecordCount")).toBe("true");
    expect(seen[1].get("searchTerm")).toBe("dave");
    expect(seen[1].getAll("genres")).toEqual(["Comedy"]);

    // Live sorts use staleTime: 0
    const randomOpts = libraryGridQueryOptions({
      api,
      userId: "u1",
      libraryId: "standup-1",
      collectionType: "movies",
      sortBy: ["Random"],
      pageSize: 24,
    });
    expect(randomOpts.staleTime).toBe(0);
    client.clear();
  });
});

describe("nextLibraryGridPage", () => {
  const page = (shown: number, kidRemoved = 0, total?: number) => ({
    Items: Array.from({ length: shown }, (_, i) => ({ Id: `${i}` })),
    TotalRecordCount: total ?? shown,
    kidRemoved,
  });

  test("a page a kid profile sees only part of is not the end", () => {
    expect(nextLibraryGridPage(page(23, 1), 0, 24, true)).toBe(24);
    expect(nextLibraryGridPage(page(0, 24), 24, 24, true)).toBe(48);
    expect(nextLibraryGridPage(page(10, 2), 48, 24, true)).toBeUndefined();
    expect(nextLibraryGridPage(page(0), 48, 24, true)).toBeUndefined();
  });

  test("a filtered grid ends at the server's total, hidden titles included", () => {
    // 60 titles on the server; the guard lowers each page's total by its own
    expect(nextLibraryGridPage(page(22, 2, 58), 0, 24, false)).toBe(24);
    expect(nextLibraryGridPage(page(24, 0, 60), 24, 24, false)).toBe(48);
    expect(nextLibraryGridPage(page(11, 1, 59), 48, 24, false)).toBeUndefined();
  });
});

describe("prioritizeLibrariesForWarm", () => {
  test("filters non-everyday/4K libraries, prioritizes Movies -> TV -> Collections -> Stand Up, and caps at 4", () => {
    const views: BaseItemDto[] = [
      { Id: "live", Name: "Live TV", CollectionType: "livetv" },
      { Id: "4k-m", Name: "4K Movies", CollectionType: "movies" },
      { Id: "4k-tv", Name: "TV Shows (4k)", CollectionType: "tvshows" },
      { Id: "music", Name: "Music", CollectionType: "music" },
      { Id: "books", Name: "Books", CollectionType: "books" },
      { Id: "mv", Name: "Music Videos", CollectionType: "musicvideos" },
      { Id: "ab", Name: "Audiobooks", CollectionType: "audiobooks" },
      { Id: "ufc", Name: "UFC", CollectionType: "movies" },
      { Id: "standup", Name: "Stand Up Comedy", CollectionType: "movies" },
      { Id: "boxsets", Name: "Collections", CollectionType: "boxsets" },
      { Id: "tv", Name: "TV Shows", CollectionType: "tvshows" },
      { Id: "movies", Name: "Movies", CollectionType: "movies" },
      { Id: "playlists", Name: "Playlists", CollectionType: "playlists" },
    ];

    expect(prioritizeLibrariesForWarm(views).map((v) => v.Id)).toEqual([
      "movies",
      "tv",
      "boxsets",
      "standup",
    ]);
  });
});

describe("prefetchLibraryLanding", () => {
  test("prefetches Movies/TV Recommended rows in parallel or sequentially and respects shouldContinue", async () => {
    const started: string[] = [];
    const firstStarted = Promise.withResolvers<void>();
    const firstGate = Promise.withResolvers<void>();

    const api = mockApi(async (_url, params) => {
      const sort = params.get("sortBy") ?? "";
      started.push(sort);
      if (sort === "PremiereDate" && started.length === 1) {
        firstStarted.resolve();
        await firstGate.promise;
      }
      return {
        Items: Array.from({ length: 25 }, (_, i) => ({ Id: `m-${i}` })),
      };
    });

    const client = new QueryClient();
    const moviesLib: BaseItemDto = {
      Id: "lib-movies",
      Name: "Movies",
      CollectionType: "movies",
    };

    // Sequential mode awaits released before starting added
    const seqPromise = prefetchLibraryLanding(
      client,
      api,
      "u1",
      moviesLib,
      390,
      { sequential: true },
    );
    await firstStarted.promise;
    expect(started).toEqual(["PremiereDate"]);
    firstGate.resolve();
    await seqPromise;
    expect(started).toEqual(["PremiereDate", "DateCreated"]);

    // Subsequent call skips fresh queries completely
    await prefetchLibraryLanding(client, api, "u1", moviesLib, 390);
    expect(started).toEqual(["PremiereDate", "DateCreated"]);

    // Respects shouldContinue between sequential rows
    const client2 = new QueryClient();
    const calls2: string[] = [];
    let keepGoing = true;
    const api2 = mockApi((_url, params) => {
      calls2.push(params.get("sortBy") ?? "");
      keepGoing = false;
      return {
        Items: Array.from({ length: 25 }, (_, i) => ({ Id: `m-${i}` })),
      };
    });
    await prefetchLibraryLanding(client2, api2, "u1", moviesLib, 390, {
      sequential: true,
      shouldContinue: () => keepGoing,
    });
    expect(calls2).toEqual(["PremiereDate"]);

    // libraryRecommendedRowQueryOptions matches the cached key
    const opts = libraryRecommendedRowQueryOptions(
      api,
      "u1",
      moviesLib,
      "released",
    );
    expect(client.getQueryData(opts.queryKey)).toHaveLength(25);

    client.clear();
    client2.clear();
  });

  test("prefetches boxsets via allCollectionsQueryOptions, grid libraries via page 0, and skips livetv/books/music", async () => {
    const prefetched: readonly unknown[][] = [];
    const client = new QueryClient();
    client.prefetchQuery = (async (opts: any) => {
      prefetched.push(opts.queryKey);
    }) as any;
    client.prefetchInfiniteQuery = (async (opts: any) => {
      prefetched.push(opts.queryKey);
    }) as any;

    const api = mockApi(() => ({ Items: [] }));

    await prefetchLibraryLanding(client, api, "u1", {
      Id: "lib-box",
      Name: "Collections",
      CollectionType: "boxsets",
    });
    await prefetchLibraryLanding(client, api, "u1", {
      Id: "lib-standup",
      Name: "Stand Up Comedy",
      CollectionType: "movies",
    });
    await prefetchLibraryLanding(client, api, "u1", {
      Id: "lib-live",
      Name: "Live TV",
      CollectionType: "livetv",
    });
    await prefetchLibraryLanding(client, api, "u1", {
      Id: "lib-music",
      Name: "Music",
      CollectionType: "music",
    });
    await prefetchLibraryLanding(client, api, "u1", {
      Id: "lib-books",
      Name: "Books",
      CollectionType: "books",
    });

    expect(prefetched).toEqual([
      [
        "library-items",
        "lib-box",
        "all-collections",
        "https://media.example.test",
        "u1",
        ["Ascending"],
        "plain",
      ],
      [
        "library-items",
        "lib-standup",
        "https://media.example.test",
        "u1",
        [],
        [],
        [],
        ["SortName"],
        ["Ascending"],
        [],
        "",
        0,
        24,
        null,
      ],
    ]);

    client.clear();
  });

  test("skips queries that are already fetching", async () => {
    let calls = 0;
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const api = mockApi(async () => {
      calls++;
      started.resolve();
      await gate.promise;
      return { Items: [{ Id: "c1" }] };
    });

    const client = new QueryClient();
    const boxsets: BaseItemDto = {
      Id: "lib-box",
      Name: "Collections",
      CollectionType: "boxsets",
    };

    const first = prefetchLibraryLanding(client, api, "u1", boxsets);
    await started.promise;
    // While first is still fetching, second call must skip cleanly
    await prefetchLibraryLanding(client, api, "u1", boxsets);
    expect(calls).toBe(1);
    gate.resolve();
    await first;
    client.clear();
  });
});
