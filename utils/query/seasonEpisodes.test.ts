import { afterEach, describe, expect, test } from "bun:test";
import { Jellyfin } from "@jellyfin/sdk";
import type { BaseItemDtoQueryResult } from "@jellyfin/sdk/lib/generated-client/models";
import { hashKey, onlineManager, QueryClient } from "@tanstack/query-core";
import axios, { type AxiosRequestConfig } from "axios";
import { PlaybackRefreshQueue } from "./playbackRefresh";
import {
  fetchSeasonEpisodes,
  kidSeasonEpisodesQueryKey,
  numberedSeasonId,
  seasonEpisodesQueryKey,
  seasonNumberEpisodesQueryKey,
} from "./seasonEpisodes";

const queues: PlaybackRefreshQueue[] = [];
afterEach(() => {
  for (const queue of queues) queue.open();
  queues.length = 0;
  onlineManager.setOnline(true);
});

describe("numberedSeasonId", () => {
  const episode = (SeasonId: string, ParentIndexNumber: number) => ({
    SeasonId,
    ParentIndexNumber,
  });

  test("names the season only when every episode is of that one season", () => {
    expect(numberedSeasonId([episode("a", 1), episode("a", 1)], 1)).toBe("a");
    expect(numberedSeasonId([], 1)).toBeUndefined();
    expect(numberedSeasonId([{}], 1)).toBeUndefined();
    // Two seasons with one number
    expect(
      numberedSeasonId([episode("a", 1), episode("b", 1)], 1),
    ).toBeUndefined();
    // A special shown inside the season
    expect(
      numberedSeasonId([episode("a", 1), episode("a", 0)], 1),
    ).toBeUndefined();
  });
});

describe("season episodes query key", () => {
  test("a kid page's list is refreshed after playback of that show", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const queue = new PlaybackRefreshQueue(client);
    queues.push(queue);
    const kid = kidSeasonEpisodesQueryKey("show", "season-1", "kid-scope");
    const other = kidSeasonEpisodesQueryKey("other", "season-1", "kid-scope");
    for (const key of [kid, other]) client.setQueryData(key, []);
    queue.stopped({ Id: "episode", SeriesId: "show" }, 700, Promise.resolve());
    await queue.flush();
    expect(client.getQueryState(kid)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  });

  test("is the show page's original online key", () => {
    // ["episodes", seriesId, seasonId, isOffline, offlineRevision]
    expect(hashKey(seasonEpisodesQueryKey("show", "season-1"))).toBe(
      hashKey(["episodes", "show", "season-1", false, 0]),
    );
  });

  test("the show page and the episode strip name the same entry", () => {
    // The show page builds it from the show and the season it lists, the
    // strip from the episode's SeriesId and SeasonId
    const show = { Id: "show" };
    const season = { Id: "season-1" };
    const episode = { SeriesId: "show", SeasonId: "season-1" };
    expect(hashKey(seasonEpisodesQueryKey(show.Id, season.Id))).toBe(
      hashKey(seasonEpisodesQueryKey(episode.SeriesId, episode.SeasonId)),
    );
  });

  test("is refreshed after playback of an episode of that show only", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const queue = new PlaybackRefreshQueue(client);
    queues.push(queue);
    const watched = seasonEpisodesQueryKey("show", "season-1");
    const sibling = seasonEpisodesQueryKey("show", "season-2");
    const other = seasonEpisodesQueryKey("other-show", "season-1");
    for (const key of [watched, sibling, other]) client.setQueryData(key, []);

    queue.stopped(
      { Id: "episode", SeriesId: "show", SeasonId: "season-1" },
      700,
      Promise.resolve(),
    );
    await queue.flush();

    expect(client.getQueryState(watched)?.isInvalidated).toBe(true);
    expect(client.getQueryState(sibling)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  });

  test("is matched by the played-status invalidation of every episode list", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const key = seasonEpisodesQueryKey("show", "season-1");
    const byNumKey = seasonNumberEpisodesQueryKey("show", 1);
    client.setQueryData(key, []);
    client.setQueryData(byNumKey, []);
    await client.invalidateQueries({ queryKey: ["episodes"] });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(byNumKey)?.isInvalidated).toBe(true);
  });
});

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

describe("fetchSeasonEpisodes", () => {
  test("supports seasonId and season number, and trims mobile image payloads while keeping TV intact", async () => {
    const { api, requests } = mockServer(() => ({
      Items: [{ Id: "ep-1", SeasonId: "season-1" }],
      TotalRecordCount: 1,
    }));

    // Mobile by seasonId
    const byId = await fetchSeasonEpisodes({
      api,
      userId: "user-1",
      seriesId: "show-1",
      seasonId: "season-1",
      isTV: false,
    });
    expect(byId).toHaveLength(1);
    expect(requests[0].get("seasonId")).toBe("season-1");
    expect(requests[0].has("season")).toBe(false);
    expect(requests[0].get("enableUserData")).toBe("true");
    expect(requests[0].get("imageTypeLimit")).toBe("1");
    expect(requests[0].getAll("enableImageTypes")).toEqual(["Primary"]);

    // Mobile by season number (RTT-1 parallel fetch)
    const bySeason = await fetchSeasonEpisodes({
      api,
      userId: "user-1",
      seriesId: "show-1",
      season: 2,
      isTV: false,
    });
    expect(bySeason).toHaveLength(1);
    expect(requests[1].get("season")).toBe("2");
    expect(requests[1].has("seasonId")).toBe(false);
    expect(requests[1].get("imageTypeLimit")).toBe("1");
    expect(requests[1].getAll("enableImageTypes")).toEqual(["Primary"]);

    // TV keeps original params untouched
    await fetchSeasonEpisodes({
      api,
      userId: "user-1",
      seriesId: "show-1",
      seasonId: "season-1",
      isTV: true,
    });
    expect(requests[2].get("seasonId")).toBe("season-1");
    expect(requests[2].has("imageTypeLimit")).toBe(false);
    expect(requests[2].has("enableImageTypes")).toBe(false);
  });
});
