import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createInstance } from "i18next";
import envelopes from "../../docs/request-notifications/progress-envelopes.fixture.json";
import en from "../../translations/en.json";
import { activityRow } from "./activityRow";
import { createRowFormat } from "./format";
import { dayAsLocalDate, isUpcomingDay } from "./release";
import { deriveRequestStage } from "./stage";
import { TitleClient } from "./titleClient";
import {
  decodeTitle,
  liveTitles,
  progressForTitle,
  type TitleKey,
  titleNotice,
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
const NOW = Date.parse("2026-12-14T20:00:00Z");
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
  return answer && titleStatus(answer[1], canRequest, i18n.t, fmt, NOW);
}

describe("the title page's blocked request", () => {
  const notice = (
    overrides: Record<string, unknown>,
    { canRequest = false, own = false } = {},
  ) => {
    const status = view(overrides, canRequest);
    return status && titleNotice(status, own, i18n.t);
  };
  const waiting = (heading: string, detail: string | null = null) => ({
    blocked: true,
    heading,
    detail,
  });
  const detail = "not_released_yet";
  const releaseDate = "2027-01-06";

  test("waiting for a release: requested, and when it comes out", () => {
    expect(notice({ detail, releaseDate: "2027-12-15" })).toEqual(
      waiting("Already requested · Not out until Dec 15, 2027"),
    );
    expect(
      notice({
        type: "tv",
        detail,
        releaseDate,
        episodes: { total: 0, imported: 0 },
      }),
    ).toEqual(waiting("Already requested · Premieres Jan 6, 2027"));
    expect(notice({ detail })).toEqual(
      waiting("Already requested · Not out yet"),
    );
    expect(notice({})).toEqual(
      waiting(
        "Already requested · No release yet",
        "No release found yet. It will be added automatically when one appears.",
      ),
    );
  });
  test("the episode count and last known status go under the heading", () => {
    const show = { type: "tv", detail, releaseDate };
    const heading = "Already requested · Next episode Jan 6, 2027";
    const episodes = { total: 2, imported: 2 };
    expect(notice({ ...show, episodes })).toEqual(
      waiting(heading, "2 of 2 episodes"),
    );
    expect(notice({ ...show, episodes, stale: true })).toEqual(
      waiting(heading, "2 of 2 episodes · Last known status"),
    );
    expect(notice({ ...show, episodes: { total: 88, imported: 813 } })).toEqual(
      waiting(heading),
    );
  });
  test("an airing show whose next episode has no date", () => {
    // Landman, live 2026-12-24: every aired episode is in the library.
    const show = { type: "tv", detail };
    const heading = "Already requested · Next episode not dated yet";
    expect(notice({ ...show, episodes: { total: 10, imported: 10 } })).toEqual(
      waiting(heading, "10 of 10 episodes"),
    );
    expect(notice({ ...show, episodes: { total: 88, imported: 813 } })).toEqual(
      waiting(heading),
    );
    for (const episodes of [null, { total: 0, imported: 0 }]) {
      expect(notice({ ...show, episodes })).toEqual(
        waiting("Already requested · Not out yet"),
      );
    }
  });
  test("any other stage keeps its wording", () => {
    for (const [stage, label] of [
      ["downloading", "Downloading"],
      ["searching", "Searching for a release"],
    ]) {
      expect(notice({ stage, detail: null })).toEqual(
        waiting("Already on the way.", label),
      );
    }
  });
  test("the viewer's own request, or one that can be requested, has no prefix", () => {
    const open = {
      blocked: false,
      heading: null,
      detail: "Not out until Jan 6, 2027",
    };
    expect(notice({ detail, releaseDate }, { own: true })).toEqual(open);
    expect(notice({ detail, releaseDate }, { canRequest: true })).toEqual(open);
  });
  test("the poster badge never says it", () => {
    expect(view({ detail, releaseDate })?.badge).toBe(
      "Not out until Jan 6, 2027",
    );
  });
});

describe("poster and request action", () => {
  test("the monitored movie without a request", () => {
    expect(view()).toMatchObject({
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
      "Not out until Jan 1, 2027",
    );
  });
  test("a movie: badge and blocked reason say the same date", () => {
    // Fight for '84, for everyone else.
    const detail = "not_released_yet";
    const line = "Not out until Feb 19, 2027";
    expect(view({ detail, releaseDate: "2027-02-19" })).toMatchObject({
      badge: line,
      detail: line,
      blocked: true,
    });
    expect(view({ detail, releaseDate: "2026-12-31" })?.badge).toBe(
      "Not out until Dec 31",
    );
    expect(
      view({ detail, releaseDate: "2027-02-19", stale: true })?.badge,
    ).toBe(`${line} · Last known status`);
  });
  test("a movie whose day has come has no release yet", () => {
    for (const releaseDate of ["2020-06-15", "2026-12-14"]) {
      expect(view({ detail: "not_released_yet", releaseDate })).toEqual(view());
    }
  });
  test("a show: premiere, next episode with counts, or no date", () => {
    const tv = (releaseDate: string | null, episodes: unknown = null) =>
      view({ type: "tv", detail: "not_released_yet", releaseDate, episodes });
    const premiere = "Premieres Jan 6, 2027";
    expect(tv("2027-01-06")?.badge).toBe(premiere);
    expect(tv("2027-01-06", { total: 0, imported: 0 })).toMatchObject({
      badge: premiere,
      detail: premiere,
      blocked: true,
    });
    expect(tv("2026-12-14")?.badge).toBe("Premieres Dec 14");
    expect(tv("2026-12-27", { total: 2, imported: 2 })?.badge).toBe(
      "Next episode Dec 27 · 2 of 2 episodes",
    );
    // The Simpsons and The Rookie, live 2026-12-24: an impossible count, but not a new show.
    expect(tv("2026-12-27", { total: 88, imported: 813 })?.badge).toBe(
      "Next episode Dec 27",
    );
    expect(tv("2027-01-06", { total: 0, imported: 144 })?.badge).toBe(
      "Next episode Jan 6, 2027",
    );
    expect(tv(null)?.badge).toBe("Not out yet");
    expect(tv(null, { total: 0, imported: 0 })?.badge).toBe("Not out yet");
    // Aired: never worded as a coming date.
    expect(tv("2026-12-13")?.badge).toBe("Not out yet");
    for (const day of [null, "2026-12-13"]) {
      expect(tv(day, { total: 10, imported: 10 })?.badge).toBe(
        "Next episode not dated yet · 10 of 10 episodes",
      );
    }
    // Nothing in the library yet.
    expect(tv(null, { total: 2, imported: 0 })?.badge).toBe(
      "Not out yet · 0 of 2 episodes",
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

describe("the viewer's own unreleased titles", () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/New_York";
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const own = (
    over: Partial<RequestProgressRecord>,
    availabilityDate: string | null = null,
    movieDay?: (id: number) => string | null,
    now = NOW,
  ) => {
    const record = {
      ...envelopes.snapshot.requests[0],
      stage: "waiting",
      detail: "not_released_yet",
      ...over,
    } as RequestProgressRecord;
    const request = {
      id: record.requestId,
      type: record.mediaType,
      status: 2,
      media: { tmdbId: record.tmdbId, status: 3 },
      requestedBy: { id: 17 },
    };
    const row = {
      request,
      stage: deriveRequestStage(request),
      fresh: true,
      availabilityDate,
    };
    const live = liveTitles(
      [row],
      new Map([[record.requestId, record]]),
      17,
      false,
      movieDay,
    );
    const progress = [...live.values()][0];
    const badge = titleStatus(progress, false, i18n.t, fmt, now);
    const line = activityRow(row, record, false, now, fmt);
    return {
      badge: badge.badge,
      row: i18n.t(line.status.key, line.status.params),
    };
  };
  const tv = (
    schedule: RequestProgressRecord["schedule"],
    episodes = { total: 0, imported: 0 },
    now = NOW,
  ) => own({ mediaType: "tv", schedule, episodes }, null, undefined, now);
  const same = (text: string) => ({ badge: text, row: text });

  test("a movie: the service's date, else the request server's", () => {
    expect(own({ releaseDate: "2027-02-19" }, "2027-05-01")).toEqual(
      same("Not out until Feb 19, 2027"),
    );
    expect(own({ releaseDate: null }, "2027-05-01")).toEqual(
      same("Not out until May 1, 2027"),
    );
    expect(own({})).toEqual(same("Not out yet"));
    expect(own({ releaseDate: "2020-06-15" })).toEqual(same("No release yet"));
    // The date the row reads from the title details already on the phone.
    expect(own({}, null, () => "2027-05-01").badge).toBe(
      "Not out until May 1, 2027",
    );
  });

  test("a show: the local day of its next episode", () => {
    const next = { season: 1, episode: 1 };
    // The Rookie: North airs on Jan 6 in New York, Jan 7 in UTC.
    expect(
      tv({ nextAiring: "2027-01-07T03:00:00Z", next, seasons: [] }),
    ).toEqual(same("Premieres Jan 6, 2027"));
    expect(tv({ next, seasons: [] })).toEqual(same("Not out yet"));
    expect(tv(null)).toEqual(same("Not out yet"));
  });

  test("a show whose time passed earlier today has no date", () => {
    const schedule = {
      nextAiring: "2026-12-14T19:00:00Z",
      next: { season: 1, episode: 1 },
      seasons: [],
    };
    expect(tv(schedule)).toEqual(same("Not out yet"));
    expect(tv(schedule, undefined, NOW - 7_200_000)).toEqual(
      same("Premieres Dec 14"),
    );
  });

  test("a date on the title page is that day in New York, not the day before", () => {
    for (const value of ["2027-01-01", "2027-01-01T00:00:00.000Z"]) {
      const d = dayAsLocalDate(value);
      expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([
        2027, 0, 1,
      ]);
    }
    for (const unknown of ["", "2027"])
      expect(dayAsLocalDate(unknown).getFullYear()).toBeNaN();
  });

  test("a badge never calls a later episode a premiere", () => {
    const schedule = {
      nextAiring: "2027-01-07T03:00:00Z",
      next: { season: 1, episode: 5 },
      seasons: [],
    };
    expect(tv(schedule)).toEqual(same("Next episode Jan 6, 2027"));
    expect(tv(schedule, { total: 4, imported: 4 }).badge).toBe(
      "Next episode Jan 6, 2027 · 4 of 4 episodes",
    );
    // No next date: the row and the badge say it's the next episode that has none.
    expect(
      tv({ nextAiring: null, seasons: [] }, { total: 10, imported: 10 }),
    ).toEqual({
      row: "Next episode not dated yet",
      badge: "Next episode not dated yet · 10 of 10 episodes",
    });
    expect(tv({ nextAiring: null, seasons: [] })).toEqual(same("Not out yet"));
    expect(tv(schedule, { total: 51, imported: 144 }).badge).toBe(
      "Next episode Jan 6, 2027",
    );
  });
});

describe("before the progress answer arrives", () => {
  test("a title or season still to come is told apart from one that is out", () => {
    expect(isUpcomingDay("2027-01-06", NOW)).toBe(true);
    expect(isUpcomingDay("2027-01-06T00:00:00.000Z", NOW)).toBe(true);
    expect(isUpcomingDay("2026-12-14", NOW)).toBe(false);
    for (const unknown of [undefined, null, "", "2027"])
      expect(isUpcomingDay(unknown, NOW)).toBe(false);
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
