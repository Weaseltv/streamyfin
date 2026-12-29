import { describe, expect, test } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import type { BaseItemDtoQueryResult } from "@jellyfin/sdk/lib/generated-client/models";
import { QueryClient } from "@tanstack/react-query";
import axios, { type AxiosRequestConfig } from "axios";
import { Freshness } from "@/constants/queryFreshness";
import { watchlistGridQueryOptions } from "./favorites";

function mockJellyfinServer(
  respond: (params: URLSearchParams) => BaseItemDtoQueryResult,
) {
  const requests: URLSearchParams[] = [];
  const client = axios.create({
    adapter: async (config) => {
      const url = new URL(axios.getUri(config as AxiosRequestConfig));
      requests.push(url.searchParams);
      return {
        data: respond(url.searchParams),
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
    api: jellyfin.createApi("https://media.example", "token", client),
    requests,
  };
}

describe("watchlistGridQueryOptions", () => {
  test("uses page size 24, Freshness.detail, deduplicated sortBy, and trimmed image params", async () => {
    const { api, requests } = mockJellyfinServer(() => ({
      Items: Array.from({ length: 24 }, (_, i) => ({
        Id: `item-${i}`,
      })),
      TotalRecordCount: 40,
    }));

    const opts = watchlistGridQueryOptions({
      api,
      userId: "user-1",
      server: "srv-1",
    });
    expect(opts.queryKey).toEqual([
      "home",
      "favorites",
      "srv-1",
      "user-1",
      "grid",
      "All",
      "SortName",
      "Ascending",
    ]);
    expect(opts.staleTime).toBe(Freshness.detail);

    const client = new QueryClient();
    const page0 = await client.fetchInfiniteQuery(opts);
    expect(page0.pages[0].items).toHaveLength(24);
    expect(page0.pages[0].total).toBe(40);
    expect(requests).toHaveLength(1);
    expect(requests[0].getAll("sortBy")).toEqual(["SortName"]);
    expect(requests[0].getAll("sortOrder")).toEqual(["Ascending"]);
    expect(requests[0].get("limit")).toBe("24");
    expect(requests[0].get("imageTypeLimit")).toBe("1");
    expect(requests[0].getAll("enableImageTypes")).toEqual([
      "Primary",
      "Backdrop",
    ]);
    expect(requests[0].get("isFavorite")).toBe("true");
    expect(requests[0].getAll("includeItemTypes")).toContain("BoxSet");
    expect(opts.getNextPageParam(page0.pages[0], page0.pages, 0, [0])).toBe(24);

    // Non-SortName sort appends SortName tie-breaker without duplicating
    const byDate = watchlistGridQueryOptions({
      api,
      userId: "user-1",
      type: "Movie",
      sortBy: "DateCreated",
      sortOrder: "Descending",
    });
    await client.fetchInfiniteQuery(byDate);
    expect(requests[1].getAll("sortBy")).toEqual(["DateCreated", "SortName"]);
    expect(requests[1].getAll("includeItemTypes")).toEqual(["Movie"]);
    await client.fetchInfiniteQuery(
      watchlistGridQueryOptions({ api, userId: "user-1", type: "Series" }),
    );
    expect(requests[2].getAll("includeItemTypes")).toEqual([
      "Series",
      "Season",
      "Episode",
    ]);
    client.clear();
  });
});
