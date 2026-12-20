import { describe, expect, test } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import type { BaseItemDtoQueryResult } from "@jellyfin/sdk/lib/generated-client/models";
import { QueryClient } from "@tanstack/react-query";
import axios, { type AxiosRequestConfig } from "axios";
import { Freshness } from "@/constants/queryFreshness";
import {
  libraryCountItemType,
  libraryCountQueryKey,
  libraryCountQueryOptions,
} from "./libraryCount";

function mockServer(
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

describe("libraryCountQueryOptions", () => {
  test("maps collection types including playlists and isolates keys by basePath + userId", () => {
    expect(libraryCountItemType("movies")).toBe("Movie");
    expect(libraryCountItemType("tvshows")).toBe("Series");
    expect(libraryCountItemType("boxsets")).toBe("BoxSet");
    expect(libraryCountItemType("playlists")).toBe("Playlist");
    expect(libraryCountItemType("homevideos")).toBe("Video");
    expect(libraryCountItemType("musicvideos")).toBe("MusicVideo");
    expect(libraryCountItemType("livetv")).toBe("TvChannel");
    expect(libraryCountItemType("folders")).toBeUndefined();

    expect(
      libraryCountQueryKey("https://media.example", "user-1", "lib-1"),
    ).toEqual(["library-count", "https://media.example", "user-1", "lib-1"]);
  });

  test("disables recursive scan for boxsets and playlists, disables images/userData, and uses Freshness.libraryCount", async () => {
    const { api, requests } = mockServer(() => ({
      Items: [],
      TotalRecordCount: 42,
    }));
    const client = new QueryClient();

    for (const [CollectionType, expectedRecursive, expectedType] of [
      ["movies", "true", "Movie"],
      ["tvshows", "true", "Series"],
      ["boxsets", "false", "BoxSet"],
      ["playlists", "false", "Playlist"],
    ] as const) {
      const opts = libraryCountQueryOptions(api, "user-1", {
        Id: `lib-${CollectionType}`,
        CollectionType,
      });
      expect(opts.staleTime).toBe(Freshness.libraryCount);
      expect(opts.queryKey).toEqual([
        "library-count",
        "https://media.example",
        "user-1",
        `lib-${CollectionType}`,
      ]);
      const count = await client.fetchQuery(opts);
      expect(count).toBe(42);
      const params = requests.at(-1)!;
      expect(params.get("recursive")).toBe(expectedRecursive);
      expect(params.get("limit")).toBe("0");
      expect(params.get("enableImages")).toBe("false");
      expect(params.get("enableUserData")).toBe("false");
      expect(params.getAll("includeItemTypes")).toEqual([expectedType]);
    }
    client.clear();
  });

  test("respects enabled override and missing inputs", () => {
    const { api } = mockServer(() => ({ Items: [], TotalRecordCount: 0 }));
    expect(
      libraryCountQueryOptions(
        api,
        "user-1",
        { Id: "lib-1" },
        { enabled: false },
      ).enabled,
    ).toBe(false);
    expect(
      libraryCountQueryOptions(null, "user-1", { Id: "lib-1" }).enabled,
    ).toBe(false);
    expect(
      libraryCountQueryOptions(api, undefined, { Id: "lib-1" }).enabled,
    ).toBe(false);
    expect(
      libraryCountQueryOptions(api, "user-1", { Id: undefined }).enabled,
    ).toBe(false);
  });
});
