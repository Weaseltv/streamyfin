import { describe, expect, test } from "bun:test";
import { createInstance } from "i18next";
import envelopes from "../../docs/request-notifications/progress-envelopes.fixture.json";
import en from "../../translations/en.json";
import { createRowFormat } from "./format";
import { deriveRequestStage } from "./stage";
import { TitleClient } from "./titleClient";
import {
  decodeTitle,
  liveTitles,
  progressForTitle,
  type TitleKey,
  titleStatus,
  titlesToRead,
} from "./titleProgress";
import type { RequestProgressRecord } from "./types";

const i18n = createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: en } } });
const fmt = createRowFormat({
  locale: "en-US",
  timeZone: "America/Los_Angeles",
});
const movie = {
  type: "movie",
  tmdbId: 1342114,
  tracked: true,
  stage: "waiting",
  detail: "no_release_found_yet",
  releaseDate: null,
  episodes: null,
  stale: false,
};
const key = "movie/1342114";
const item = (id: number, mediaType = "movie", status = 3) => ({
  id,
  mediaType,
  mediaInfo: { status },
});
function view(overrides: Record<string, unknown> = {}, canRequest = false) {
  const answer = decodeTitle({ ...movie, ...overrides });
  return (
    answer &&
    titleStatus(answer[1], canRequest, i18n.t, (day) =>
      fmt.releaseOn(day, Date.parse("2026-12-14T20:00:00Z")),
    )
  );
}

describe("poster and request action", () => {
  test("the monitored movie without a request", () => {
    expect(view()).toEqual({
      badge: "No release yet",
      detail:
        "No release found yet. It will be added automatically when one appears.",
      blocked: true,
    });
    expect(i18n.t("request_status.detail.already_on_the_way")).toBe(
      "Already on the way.",
    );
  });
  test("unreleased with and without a calendar date", () => {
    const detail = "not_released_yet";
    expect(view({ detail })?.detail).toBe("Not out yet");
    expect(view({ detail, releaseDate: "2027-01-01" })?.badge).toBe(
      "Not out yet · Coming Jan 1, 2027",
    );
  });
  test("stages reuse own-row labels without percentages or private fields", () => {
    for (const [stage, badge] of Object.entries({
      searching: "Searching for a release",
      queued: "Queued for download",
      downloading: "Downloading",
      checking: "Checking download",
      unpacking: "Unpacking",
      importing: "Importing",
      adding_to_library: "Adding to your library",
      confirming_availability: "Finishing up",
      paused: "Download paused",
      ready: "Ready to watch",
    })) {
      expect(
        view({
          stage,
          detail: null,
          requestedBy: "A name",
          stageProgress: 0.7,
        }),
      ).toEqual({
        badge,
        detail: badge,
        blocked: stage !== "ready",
      });
    }
    expect(
      view({ stage: "searching", detail: "download_failed_retrying" })?.detail,
    ).toContain("Waiting for its replacement");
  });
  test("stale series show counts, preserve ability to request more seasons", () => {
    const label = "Downloading · 3 of 8 episodes · Last known status";
    expect(
      view(
        {
          type: "tv",
          stale: true,
          stage: "downloading",
          episodes: { total: 8, imported: 3 },
        },
        true,
      ),
    ).toEqual({ badge: label, detail: label, blocked: false });
  });
  test("ignore untracked, malformed and request-only responses", () => {
    expect(view({ tracked: false })).toBeNull();
    expect(view({ stage: "declined" })).toBeNull();
    expect(view({ type: "person" })).toBeNull();
    expect(view({ tmdbId: 0 })).toBeNull();
    expect(view({ stage: null })).toBeNull();
  });
  test("a verified own record wins even if the shared lookup completed first", () => {
    const record = {
      ...envelopes.snapshot.requests[0],
      tmdbId: movie.tmdbId,
    } as RequestProgressRecord;
    const request = {
      id: record.requestId,
      type: "movie",
      status: 2,
      media: { tmdbId: movie.tmdbId, status: 3 },
      requestedBy: { id: 17 },
    };
    const queue = [
      { request, stage: deriveRequestStage(request), fresh: true },
    ];
    const records = new Map([[record.requestId, record]]);
    const shared = new Map([decodeTitle(movie)!]);
    const result = item(movie.tmdbId);
    const live = liveTitles(queue, records, 17, false);
    expect(titlesToRead([result], live)).toEqual([]);
    expect(progressForTitle(result, live, shared)?.stage).toBe("downloading");
    expect(
      progressForTitle(result, liveTitles(queue, records, 18, false), shared)
        ?.stage,
    ).toBe("waiting");
    expect(
      progressForTitle(item(movie.tmdbId, "movie", 5), live, shared),
    ).toBeUndefined();
  });
  test("only Processing and partial TV without a matching live record", () => {
    const live = new Map<TitleKey, unknown>([[key, { stage: "downloading" }]]);
    const results = [
      item(movie.tmdbId),
      item(movie.tmdbId, "tv", 4),
      item(2, "movie", 4),
      ...[1, 2, 5, 6, 7].map((status) => item(4, "tv", status)),
      item(8),
      item(8),
      item(9, "person"),
    ];
    expect(titlesToRead(results, live)).toEqual(["tv/1342114", "movie/8"]);
  });
});

describe("title reads", () => {
  test("30 results share one batch, including concurrent renders and scrolling back", async () => {
    let now = 0;
    const paths: string[] = [];
    const items = Array.from({ length: 30 }, (_, i) =>
      item(i + 1, i % 2 ? "movie" : "tv"),
    );
    const keys = titlesToRead(items, new Map());
    const client = new TitleClient(
      async (path) => {
        paths.push(path);
        return {
          kind: "ok",
          body: {
            titles: items
              .map(({ mediaType, id }) => ({
                ...movie,
                type: mediaType,
                tmdbId: id,
              }))
              .reverse(),
          },
        };
      },
      () => {},
      () => now,
    );
    const [result] = await Promise.all([
      client.batch(keys),
      client.batch(keys),
    ]);
    expect(result.size).toBe(30);
    expect(paths).toEqual([
      "titles?movie=2,4,6,8,10,12,14,16,18,20,22,24,26,28,30&tv=1,3,5,7,9,11,13,15,17,19,21,23,25,27,29",
    ]);
    now = 59999;
    expect((await client.batch([...keys].reverse())).size).toBe(30);
    expect(paths.length).toBe(1);
    now = 60000;
    await client.batch(keys);
    expect(paths.length).toBe(2);
  });
  test("split at 40, cache misses, ignore unrelated ids", async () => {
    const paths: string[] = [];
    const client = new TitleClient(
      async (path) => {
        paths.push(path);
        return { kind: "ok", body: { titles: [movie] } };
      },
      () => {},
    );
    const keys = titlesToRead(
      Array.from({ length: 41 }, (_, i) => item(i + 1)),
      new Map(),
    );
    expect((await client.batch(keys)).size).toBe(0);
    await client.batch(keys);
    expect(paths.length).toBe(2);
    expect(paths[1]).toBe("titles?movie=41");
  });
  test("detail is a separate read and checks both type and id", async () => {
    const paths: string[] = [];
    const client = new TitleClient(
      async (path) => {
        paths.push(path);
        return { kind: "ok", body: movie };
      },
      () => {},
    );
    const signal = new AbortController().signal;
    expect((await client.detail(key, signal))?.detail).toBe(movie.detail);
    expect(await client.detail("tv/1342114", signal)).toBeUndefined();
    expect(paths).toEqual(["title/movie/1342114", "title/tv/1342114"]);
  });
  for (const status of [404, 503, 401, 0]) {
    test(`${status || "network error"} falls back, only 401 signals auth recovery`, async () => {
      let auth = 0;
      let now = 100;
      let calls = 0;
      const client = new TitleClient(
        async () => {
          calls++;
          if (!status) throw Error("offline");
          return { kind: "http", status, retryAfter: "90" };
        },
        () => {
          auth++;
        },
        () => now,
      );
      const signal = new AbortController().signal;
      expect((await client.batch([key])).size).toBe(0);
      expect(auth).toBe(status === 401 ? 1 : 0);
      now += 60000;
      expect(await client.detail(key, signal)).toBeUndefined();
      expect(calls).toBe(status === 503 ? 1 : 2);
      now += 30000;
      await client.detail(key, signal);
      expect(calls).toBe(status === 503 ? 2 : 3);
    });
  }
  test("an aborted detail cannot signal auth failure", async () => {
    const controller = new AbortController();
    let auth = 0;
    const client = new TitleClient(
      async () => {
        controller.abort();
        return { kind: "http", status: 401 };
      },
      () => {
        auth++;
      },
    );
    expect(await client.detail(key, controller.signal)).toBeUndefined();
    expect(auth).toBe(0);
  });
});
