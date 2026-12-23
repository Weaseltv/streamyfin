import { describe, expect, test } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import axios, { type AxiosRequestConfig } from "axios";
import {
  cachedBatchedJustWatchHomeRow,
  cachedServiceCodes,
  clearJustWatchCache,
  clearJustWatchItems,
  JUSTWATCH_HOME_ROWS,
  loadBatchedJustWatchItems,
  loadJustWatchLists,
  loadRankedItems,
  parseServiceCodes,
  serverServiceCode,
} from "./justWatchLists";

const id = (n: number) => n.toString(16).padStart(32, "0");

function server(respond: (url: URL) => unknown) {
  const requests: URL[] = [];
  const client = axios.create({
    adapter: async (config) => {
      const url = new URL(axios.getUri(config as AxiosRequestConfig));
      requests.push(url);
      return {
        data: respond(url),
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    },
  });
  const jellyfin = new Jellyfin({
    clientInfo: { name: "WeaselPlex", version: "test" },
    deviceInfo: { name: "test", id: "test" },
  });
  return {
    api: jellyfin.createApi("https://jellyfin.example", "test-token", client),
    requests,
  };
}

describe("the server's JustWatch lists", () => {
  test("reads the member's lists from display preferences, as the TV does", async () => {
    const { api, requests } = server(() => ({
      Id: "justwatch-home",
      CustomPrefs: {
        movie_chart: `${id(1)},${id(2)}`,
        top_10_shows: "",
        updated: "2026-10-16T13:23:14Z",
        tvhome: "",
      },
    }));
    const lists = await loadJustWatchLists(api, "member", "justwatch-home");
    expect(lists.movie_chart).toEqual([id(1), id(2)]);
    expect(lists.top_10_shows).toEqual([]);
    expect(lists.updated).toBeUndefined();
    const url = requests[0];
    expect(url.pathname).toBe("/DisplayPreferences/justwatch-home");
    expect(url.searchParams.get("userId")).toBe("member");
    expect(url.searchParams.get("client")).toBe("WeaselPlex");
  });

  test("loads the Nov 3 TV collection feeds, retaining rank and 25 visible titles", async () => {
    const keys = [
      "trending_movies",
      "trending_shows",
      "recently_released",
      "movie_roulette",
    ];
    const ids = Array.from({ length: 30 }, (_, i) => id(i + 1));
    const { api, requests } = server((url) =>
      url.pathname.startsWith("/DisplayPreferences/")
        ? {
            CustomPrefs: Object.fromEntries(
              keys.map((key) => [key, ids.join(",")]),
            ),
          }
        : {
            Items: ids
              .filter((value) => value !== id(2))
              .reverse()
              .map((Id) => ({ Id })),
          },
    );
    const lists = await loadJustWatchLists(api, "member", "justwatch-home");
    expect(JUSTWATCH_HOME_ROWS.map((row) => row.key)).toEqual(keys);
    for (const row of JUSTWATCH_HOME_ROWS) {
      const items = await loadRankedItems(
        api,
        "member",
        lists[row.key],
        row.size,
      );
      expect(items.map((item) => item.Id)).toEqual([
        id(1),
        ...ids.slice(2, 26),
      ]);
      expect(items).toHaveLength(25);
    }
    expect(
      requests.every((url) => url.searchParams.get("userId") === "member"),
    ).toBe(true);
  });

  test("slices ranked ids to size + 10 before chunking and falls back if more than 10 are hidden", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => id(i + 1));
    const { api, requests } = server((url) => ({
      // The server answers in its own order and leaves out what the member can't see
      Items: url.searchParams
        .getAll("ids")
        .flatMap((v) => v.split(","))
        .filter((v) => v !== id(2))
        .reverse()
        .map((v) => ({ Id: v, Name: v })),
    }));
    const items = await loadRankedItems(api, "member", ids, 10);
    expect(items.map((item) => item.Id)).toEqual([id(1), ...ids.slice(2, 11)]);
    // Slicing 120 -> 20 fits in one 50-id chunk instead of 3 requests
    expect(requests).toHaveLength(1);
    expect(requests[0].searchParams.get("userId")).toBe("member");
    expect(requests[0].searchParams.get("imageTypeLimit")).toBe("1");
    expect(await loadRankedItems(api, "member", [], 10)).toEqual([]);

    // Full list (>100 visible requested) still chunks by 50 IDs
    const { api: chunkApi, requests: chunkRequests } = server((url) => ({
      Items: url.searchParams
        .getAll("ids")
        .flatMap((v) => v.split(","))
        .reverse()
        .map((v) => ({ Id: v, Name: v })),
    }));
    const full = await loadRankedItems(chunkApi, "member", ids, 120);
    expect(full).toHaveLength(120);
    expect(chunkRequests).toHaveLength(3);

    // If more than 10 of the first `size + 10` are hidden, fallback fetches the rest
    const hidden = new Set(ids.slice(0, 15));
    const { api: fallbackApi, requests: fallbackRequests } = server((url) => ({
      Items: url.searchParams
        .getAll("ids")
        .flatMap((v) => v.split(","))
        .filter((v) => !hidden.has(v))
        .map((v) => ({ Id: v, Name: v })),
    }));
    const filled = await loadRankedItems(fallbackApi, "member", ids, 10);
    expect(filled.map((item) => item.Id)).toEqual(ids.slice(15, 25));
    expect(fallbackRequests.length).toBeGreaterThan(1);
  });

  test("batches overlapping JustWatch Home rows into deduplicated requests scoped per server and user", async () => {
    clearJustWatchCache();
    const sharedMovies = Array.from({ length: 30 }, (_, i) => id(i + 1));
    const shows = Array.from({ length: 20 }, (_, i) => id(100 + i));
    const { api, requests } = server((url) => {
      if (url.pathname.startsWith("/DisplayPreferences/")) {
        return {
          Id: "justwatch-home",
          CustomPrefs: {
            trending_movies: sharedMovies.join(","),
            trending_shows: shows.join(","),
            recently_released: [...sharedMovies.slice(5), id(50)].join(","),
            movie_roulette: [...sharedMovies].reverse().join(","),
          },
        };
      }
      return {
        Items: url.searchParams
          .getAll("ids")
          .flatMap((v) => v.split(","))
          .map((v) => ({ Id: v, Name: v })),
      };
    });

    const direct = await loadBatchedJustWatchItems(
      api,
      "member",
      {
        trending_movies: sharedMovies,
        trending_shows: shows,
        recently_released: [...sharedMovies.slice(5), id(50)],
        movie_roulette: [...sharedMovies].reverse(),
      },
      JUSTWATCH_HOME_ROWS,
    );
    expect(direct.trending_movies).toHaveLength(25);
    expect(direct.trending_shows).toHaveLength(20);
    expect(direct.recently_released[0].Id).toBe(id(6));
    expect(direct.movie_roulette[0].Id).toBe(id(30));
    // 51 unique IDs across all 4 rows -> 2 chunks instead of 4 separate row requests
    expect(requests).toHaveLength(2);

    // Concurrent Home rows share ONE prefs fetch + ONE batched items fetch per (basePath, userId)
    requests.length = 0;
    const [m1, s1, r1, rou1] = await Promise.all([
      cachedBatchedJustWatchHomeRow(api, "user-a", "trending_movies"),
      cachedBatchedJustWatchHomeRow(api, "user-a", "trending_shows"),
      cachedBatchedJustWatchHomeRow(api, "user-a", "recently_released"),
      cachedBatchedJustWatchHomeRow(api, "user-a", "movie_roulette"),
    ]);
    expect(m1).toHaveLength(25);
    expect(s1).toHaveLength(20);
    expect(r1).toHaveLength(25);
    expect(rou1).toHaveLength(25);
    const prefsCountA = requests.filter((u) =>
      u.pathname.startsWith("/DisplayPreferences/"),
    ).length;
    const itemsCountA = requests.filter(
      (u) => !u.pathname.startsWith("/DisplayPreferences/"),
    ).length;
    expect(prefsCountA).toBe(1);
    expect(itemsCountA).toBe(2);

    // Something was played: the cards are read again, the ranked lists are not
    clearJustWatchItems();
    await cachedBatchedJustWatchHomeRow(api, "user-a", "trending_movies");
    expect(
      requests.filter((u) => u.pathname.startsWith("/DisplayPreferences/")),
    ).toHaveLength(1);
    expect(
      requests.filter((u) => !u.pathname.startsWith("/DisplayPreferences/")),
    ).toHaveLength(4);

    // A different user gets their own scoped fetch (never reuses user-a's rows)
    const beforeB = requests.length;
    await cachedBatchedJustWatchHomeRow(api, "user-b", "trending_movies");
    expect(requests.length).toBeGreaterThan(beforeB);
    expect(requests[requests.length - 1].searchParams.get("userId")).toBe(
      "user-b",
    );
    clearJustWatchCache();
  });
});

describe("the server's streaming collection codes", () => {
  const netflix = "5f1c0000000000000000000000000ae2";
  const showtime = "0A9B00000000000000000000000000B7";

  test("are kept as pairs from `service_codes` and parsed by collection id", async () => {
    const { api } = server(() => ({
      Id: "justwatch-home",
      CustomPrefs: {
        service_codes: ` ${netflix}=nfx,${showtime}=sho,,broken,=xyz,${id(9)}= `,
        top_10_movies_nfx: `${id(1)},${id(2)}`,
      },
    }));
    const lists = await loadJustWatchLists(api, "member", "justwatch-home");
    expect(lists.top_10_movies_nfx).toEqual([id(1), id(2)]);
    const codes = parseServiceCodes(lists.service_codes);
    expect(codes && Object.fromEntries(codes)).toEqual({
      [netflix]: "nfx",
      [showtime.toLowerCase()]: "sho",
    });
  });

  test("match collection ids with or without dashes, in any case", () => {
    const codes = parseServiceCodes([`${netflix}=nfx`, `${showtime}=sho`])!;
    expect(serverServiceCode(codes, netflix)).toBe("nfx");
    expect(serverServiceCode(codes, netflix.toUpperCase())).toBe("nfx");
    expect(
      serverServiceCode(codes, "5f1c0000-0000-0000-0000-000000000ae2"),
    ).toBe("nfx");
    expect(
      serverServiceCode(codes, "0a9b0000-0000-0000-0000-0000000000b7"),
    ).toBe("sho");
    expect(serverServiceCode(codes, id(3))).toBeNull();
    expect(serverServiceCode(codes, undefined)).toBeNull();
  });

  test("are null when the server sends none, so the built-in table applies", async () => {
    expect(parseServiceCodes(undefined)).toBeNull();
    expect(parseServiceCodes([])).toBeNull();
    const { api, requests } = server(() => ({
      Id: "justwatch-home",
      CustomPrefs: { service_codes: "", movie_chart: id(1) },
    }));
    expect(await cachedServiceCodes(api, "member-without-codes")).toBeNull();
    // From the same cached `justwatch-home` read as Home's rows
    expect(await cachedServiceCodes(api, "member-without-codes")).toBeNull();
    expect(requests).toHaveLength(1);
    expect(requests[0].pathname).toBe("/DisplayPreferences/justwatch-home");
  });
});
