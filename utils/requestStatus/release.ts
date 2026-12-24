/**
 * When a title that isn't out yet comes out, in words. The one place that decides it, so a queue
 * row, a poster badge, the title page and its Request button can't say different things. Pure.
 */
import type { RowFormat } from "./activityRow";
import { isInstant } from "./progressRecord";
import type { ProgressEpisodes, ProgressSchedule, Text } from "./types";

type ReleaseFormat = Pick<RowFormat, "releaseOn">;

/** "YYYY-MM-DD" for the device's local calendar day. */
export function localDay(nowMs: number): string {
  const d = new Date(nowMs);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** A calendar day "YYYY-MM-DD". Compare and format it as text, never through `new Date(day)`. */
export const isCalendarDay = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v));

/**
 * A calendar day (or a date with a time, as TMDB sends it) as a `Date` on that same local day.
 * `new Date("2027-01-06")` is midnight UTC, which is still Jan 5 in the US.
 */
export function dayAsLocalDate(value: string): Date {
  const day = value.slice(0, 10);
  if (!isCalendarDay(day)) return new Date(Number.NaN);
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

/** A title's first day (a date, or a date with a time) is still to come. */
export const isUpcomingDay = (
  value: string | null | undefined,
  nowMs: number,
): boolean => {
  const day = value?.slice(0, 10);
  return isCalendarDay(day) && day > localDay(nowMs);
};

/** A movie that comes out on a later day. */
export const notOutUntil = (
  day: string,
  nowMs: number,
  fmt: ReleaseFormat,
): Text => ({
  key: "request_status.status.not_out_until",
  params: { date: fmt.releaseOn(day, nowMs) },
});

/** Out, but nothing to download has turned up: never worded as unreleased. */
export const noReleaseYet = (): ReleaseWording => ({
  kind: "no_release",
  status: { key: "request_status.status.no_release_yet" },
  detail: { key: "request_status.detail.no_release_found_yet" },
});

export interface ReleaseFacts {
  /** "movie" or "tv". */
  mediaType: string;
  /** The movie's local calendar day; for a show, only used when it has no `schedule`. */
  releaseDate?: string | null;
  /** A show's own schedule, when the viewer has its live record. */
  schedule?: ProgressSchedule | null;
  episodes?: ProgressEpisodes | null;
  /** Some episodes are already out or on the server, even when `episodes` can't be shown. */
  started?: boolean;
  /** Some episodes are in the library, even when `episodes` can't be shown. */
  inLibrary?: boolean;
}

export interface ReleaseWording {
  /** `no_release`: its known date has come, so it is out and waiting for a release. */
  kind: "dated" | "undated" | "no_release";
  status: Text;
  detail: Text;
}

/** The local day of a show's next episode, unless that time has already passed. */
function nextEpisodeDay(facts: ReleaseFacts, nowMs: number): string | null {
  if (facts.schedule) {
    const { nextAiring } = facts.schedule;
    if (!isInstant(nextAiring)) return null;
    const at = Date.parse(nextAiring);
    return at > nowMs ? localDay(at) : null;
  }
  const day = facts.releaseDate;
  return isCalendarDay(day) && day >= localDay(nowMs) ? day : null;
}

/**
 * The wording for a title the progress service calls `not_released_yet`.
 * `place` "row" names the season of a later premiere; a badge has no room for it.
 * Without a date, a show with episodes in the library says so about its next episode.
 */
export function releaseWording(
  facts: ReleaseFacts,
  nowMs: number,
  fmt: ReleaseFormat,
  place: "row" | "title",
): ReleaseWording {
  const undated: ReleaseWording = {
    kind: "undated",
    status: { key: "request_status.status.not_out_yet" },
    detail: { key: "request_status.detail.no_release_date" },
  };
  if (facts.mediaType !== "tv") {
    const day = facts.releaseDate;
    if (!isCalendarDay(day)) return undated;
    if (day <= localDay(nowMs)) return noReleaseYet();
    return {
      kind: "dated",
      status: notOutUntil(day, nowMs, fmt),
      detail: { key: "request_status.detail.added_after_release" },
    };
  }
  const day = nextEpisodeDay(facts, nowMs);
  if (!day) {
    const inLibrary = facts.inLibrary || (facts.episodes?.imported ?? 0) > 0;
    return inLibrary
      ? {
          kind: "undated",
          status: { key: "request_status.status.next_not_dated" },
          detail: { key: "request_status.detail.added_as_episodes_air" },
        }
      : undated;
  }
  const date = fmt.releaseOn(day, nowMs);
  const next = facts.schedule?.next;
  const someOut =
    facts.started ||
    (facts.episodes?.total ?? 0) > 0 ||
    (facts.episodes?.imported ?? 0) > 0;
  const premiere =
    place === "row" && next
      ? next.episode === 1
      : !someOut && (next?.episode ?? 1) === 1;
  let status: Text;
  if (!premiere) {
    status = { key: "request_status.detail.next_episode", params: { date } };
  } else if (place === "row" && next && next.season > 1) {
    status = {
      key: "request_status.status.season_premieres",
      params: { season: next.season, date },
    };
  } else {
    status = { key: "request_status.status.premieres", params: { date } };
  }
  return {
    kind: "dated",
    status,
    detail: { key: "request_status.detail.added_as_episodes_air" },
  };
}
