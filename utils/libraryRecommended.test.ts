import { describe, expect, test } from "bun:test";
import type { Api } from "@jellyfin/sdk";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import {
  loadJustAdded,
  loadJustReleased,
  loadSuggestions,
  maxPremiereDateForHour,
  minPremiereDateForWindow,
  uniqueRowIds,
} from "./libraryRecommended";

function mockApi(
  handler: (
    url: string,
    params: URLSearchParams,
  ) => Promise<BaseItemDto[]> | BaseItemDto[],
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
        const items = await handler(parsed.pathname, parsed.searchParams);
        return { data: { Items: items } };
      },
    },
  } as unknown as Api;
}

describe("uniqueRowIds", () => {
  test("rows keep their own name and order when no two share one", () => {
    const keys = ["released", "added", "suggestions", "top10-nfx", "top10-dnp"];
    expect(uniqueRowIds(keys)).toEqual(keys);
  });
  test("a second row with the same name gets its position, the first keeps the name", () => {
    expect(
      uniqueRowIds(["released", "top10-mxx", "top10-nfx", "top10-mxx"]),
    ).toEqual(["released", "top10-mxx", "top10-nfx", "top10-mxx#3"]);
  });
  test("never hands out the same identity twice", () => {
    const ids = uniqueRowIds(["a", "a", "a#1", "a", "a#1"]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("maxPremiereDateForHour & minPremiereDateForWindow", () => {
  test("rounds maxPremiereDate up to the end of the current hour for cache stability", () => {
    const early = maxPremiereDateForHour(new Date("2026-12-18T14:01:05.123Z"));
    const late = maxPremiereDateForHour(new Date("2026-12-18T14:58:42.890Z"));
    expect(early).toBe("2026-12-18T14:59:59.999Z");
    expect(late).toBe(early);
  });

  test("rounds minPremiereDate down to start of hour N days ago", () => {
    const early = minPremiereDateForWindow(
      30,
      new Date("2026-12-18T14:01:05.123Z"),
    );
    const late = minPremiereDateForWindow(
      30,
      new Date("2026-12-18T14:58:42.890Z"),
    );
    expect(early).toBe("2026-11-18T14:00:00.000Z");
    expect(late).toBe(early);
    expect(
      minPremiereDateForWindow(180, new Date("2026-12-18T14:37:12.456Z")),
    ).toBe("2026-06-21T14:00:00.000Z");
  });
});

describe("libraryRecommended loaders", () => {
  const fullRow = (prefix: string): BaseItemDto[] =>
    Array.from({ length: 25 }, (_, i) => ({ Id: `${prefix}-${i}` }));

  test("loadJustReleased and loadJustAdded bound image types, use PremiereDate window on movies, and avoid fallback on full rows", async () => {
    const seen: URLSearchParams[] = [];
    const api = mockApi((_url, params) => {
      seen.push(params);
      return fullRow("m");
    });

    const released = await loadJustReleased(api, "u1", {
      id: "movies",
      movies: true,
    });
    await loadJustAdded(api, "u1", { id: "movies", movies: true });

    expect(released).toHaveLength(25);
    expect(seen).toHaveLength(2);
    expect(seen[0].getAll("enableImageTypes")).toEqual(["Primary", "Backdrop"]);
    expect(seen[0].get("imageTypeLimit")).toBe("1");
    expect(seen[0].get("maxPremiereDate")).toMatch(/:59:59\.999Z$/);
    expect(seen[0].get("minPremiereDate")).toMatch(/:00:00\.000Z$/);
    // Movies use a 180-day window
    const diffDays =
      (Date.parse(seen[0].get("maxPremiereDate")!) -
        Date.parse(seen[0].get("minPremiereDate")!)) /
      (24 * 60 * 60 * 1000);
    expect(diffDays).toBeGreaterThan(179);
    expect(diffDays).toBeLessThan(181);
    expect(seen[1].getAll("enableImageTypes")).toEqual(["Primary", "Backdrop"]);
    expect(seen[1].get("imageTypeLimit")).toBe("1");
  });

  test("loadJustReleased and loadJustAdded request Primary-only images and 30-day window on TV episodes", async () => {
    const seen: URLSearchParams[] = [];
    const api = mockApi((_url, params) => {
      seen.push(params);
      return fullRow("ep");
    });

    await loadJustReleased(api, "u1", { id: "tv", movies: false });
    await loadJustAdded(api, "u1", { id: "tv", movies: false });

    expect(seen).toHaveLength(2);
    expect(seen[0].getAll("enableImageTypes")).toEqual(["Primary"]);
    expect(seen[1].getAll("enableImageTypes")).toEqual(["Primary"]);
    const diffDays =
      (Date.parse(seen[0].get("maxPremiereDate")!) -
        Date.parse(seen[0].get("minPremiereDate")!)) /
      (24 * 60 * 60 * 1000);
    expect(diffDays).toBeGreaterThan(29);
    expect(diffDays).toBeLessThan(31);
  });

  test("loadJustReleased falls back to an unbounded query when windowed results have fewer than 25 items", async () => {
    const seen: URLSearchParams[] = [];
    const api = mockApi((_url, params) => {
      seen.push(params);
      if (params.get("minPremiereDate")) {
        return [{ Id: "recent-1" }, { Id: "recent-2" }];
      }
      return [
        { Id: "recent-1" },
        { Id: "recent-2" },
        { Id: "archive-1" },
        { Id: "archive-2" },
      ];
    });

    const result = await loadJustReleased(api, "u1", {
      id: "classic-movies",
      movies: true,
    });

    expect(seen).toHaveLength(2);
    expect(seen[0].get("minPremiereDate")).toMatch(/:00:00\.000Z$/);
    expect(seen[1].get("minPremiereDate")).toBeNull();
    expect(seen[1].get("maxPremiereDate")).toMatch(/:59:59\.999Z$/);
    expect(result.map((i) => i.Id)).toEqual([
      "recent-1",
      "recent-2",
      "archive-1",
      "archive-2",
    ]);
  });

  test("loadSuggestions launches newest and random in parallel with watched and strips seed images/userData", async () => {
    const calls: URLSearchParams[] = [];
    let releaseWatched!: () => void;
    const watchedGate = new Promise<void>((resolve) => {
      releaseWatched = resolve;
    });

    const api = mockApi(async (_url, params) => {
      calls.push(params);
      if (params.get("filters") === "IsPlayed") {
        // Before watched resolves, newest and random must ALREADY have started.
        await watchedGate;
        return [{ Id: "ep1", SeriesId: "s1" }];
      }
      if (params.get("ids")) {
        return [{ Id: "s1", Genres: ["Sci-Fi"] }];
      }
      if (params.get("genres")) {
        return [{ Id: "s1" }, { Id: "g1" }];
      }
      if (params.get("sortBy") === "DateCreated") {
        return [{ Id: "n1" }];
      }
      return [{ Id: "r1" }, { Id: "n1" }];
    });

    const promise = loadSuggestions(api, "u1", { id: "tv", movies: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(3);
    expect(calls.some((p) => p.get("sortBy") === "DateCreated")).toBe(true);
    expect(
      calls.some((p) => p.get("sortBy") === "Random" && !p.get("genres")),
    ).toBe(true);
    expect(calls.some((p) => p.get("filters") === "IsPlayed")).toBe(true);

    releaseWatched();
    const result = await promise;

    const watchedCall = calls.find((p) => p.get("filters") === "IsPlayed")!;
    expect(watchedCall.get("enableImages")).toBe("false");
    expect(watchedCall.get("enableUserData")).toBe("false");
    expect(watchedCall.get("limit")).toBe("25");

    const seedCall = calls.find((p) => p.get("ids") === "s1")!;
    expect(seedCall.get("enableImages")).toBe("false");
    expect(seedCall.get("enableUserData")).toBe("false");

    const unwatchedCalls = calls.filter((p) => p.get("isPlayed") === "false");
    expect(unwatchedCalls).toHaveLength(3);
    for (const c of unwatchedCalls) {
      expect(c.getAll("enableImageTypes")).toEqual(["Primary", "Backdrop"]);
      expect(c.get("imageTypeLimit")).toBe("1");
    }

    // Seed s1 excluded, duplicate n1 deduplicated
    expect(result.map((item) => item.Id).sort()).toEqual(["g1", "n1", "r1"]);
  });
});
