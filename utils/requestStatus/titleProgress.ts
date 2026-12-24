import { MediaStatus } from "../jellyseerr/server/constants/media";
import { liveRecordFor, movieReleaseDay, type RowFormat } from "./activityRow";
import { recordStageLabel } from "./progressRecord";
import {
  isCalendarDay,
  noReleaseYet,
  type ReleaseFacts,
  releaseWording,
} from "./release";
import type {
  ProgressEpisodes,
  ProgressSchedule,
  RequestProgressRecord,
  RequestStatusItem,
  Text,
} from "./types";

export type TitleKey = `${"movie" | "tv"}/${number}`;
export interface TitleItem {
  id: number;
  mediaType?: string;
  mediaInfo?: { status?: number; mediaType?: string };
}

export function titleKey(type: unknown, id: unknown): TitleKey | null {
  return (type === "movie" || type === "tv") &&
    typeof id === "number" &&
    Number.isSafeInteger(id) &&
    id > 0
    ? `${type}/${id}`
    : null;
}

export function eligibleTitle(item?: TitleItem): TitleKey | null {
  const type = item?.mediaType ?? item?.mediaInfo?.mediaType;
  const status = item?.mediaInfo?.status;
  if (
    status !== MediaStatus.PROCESSING &&
    !(type === "tv" && status === MediaStatus.PARTIALLY_AVAILABLE)
  )
    return null;
  return titleKey(type, item?.id);
}

/** An own show without a schedule has no date, as in My Requests. */
const NO_SCHEDULE: ProgressSchedule = { seasons: [] };

/** Use the same identity, quality and season checks as My Requests. Prefer HD when both match. */
export function liveTitles(
  items: readonly RequestStatusItem[],
  records: ReadonlyMap<number, RequestProgressRecord>,
  viewer: number | null,
  stale: boolean,
  /** The day a movie comes out from the title details already on the phone, when known. */
  movieDay?: (tmdbId: number) => string | null | undefined,
) {
  const result = new Map<TitleKey, TitleProgress>();
  for (const item of items) {
    const record = liveRecordFor(item, records, viewer);
    if (!record) continue;
    const key = titleKey(record.mediaType, record.tmdbId);
    if (!key || (record.is4k && result.has(key))) continue;
    result.set(key, {
      mediaType: record.mediaType,
      stage: record.stage,
      detail: record.detail,
      episodes: record.episodes,
      releaseDate:
        movieReleaseDay(item, record) ??
        (record.mediaType === "movie" ? movieDay?.(record.tmdbId) : null),
      schedule: record.schedule ?? NO_SCHEDULE,
      stale: record.stale || stale || !item.fresh,
    });
  }
  return result;
}

export function progressForTitle(
  item: TitleItem | undefined,
  live: ReadonlyMap<TitleKey, TitleProgress>,
  shared?: ReadonlyMap<TitleKey, TitleProgress>,
) {
  const key = eligibleTitle(item);
  return key ? (live.get(key) ?? shared?.get(key)) : undefined;
}

export function titlesToRead(
  items: readonly (TitleItem | undefined)[],
  live: ReadonlyMap<TitleKey, unknown>,
) {
  const keys = new Set<TitleKey>();
  for (const item of items) {
    const key = eligibleTitle(item);
    if (key && !live.has(key)) keys.add(key);
  }
  return [...keys];
}

const stages = new Set([
  "waiting",
  "searching",
  "queued",
  "downloading",
  "checking",
  "unpacking",
  "importing",
  "adding_to_library",
  "confirming_availability",
  "paused",
  "ready",
]);

export interface TitleProgress
  extends Pick<
      RequestProgressRecord,
      "stage" | "detail" | "episodes" | "stale"
    >,
    ReleaseFacts {}

/** Only copy display fields. A batch may be unordered, incomplete or from an older server. */
export function decodeTitle(value: unknown): [TitleKey, TitleProgress] | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const key = titleKey(v.type, v.tmdbId);
  if (
    !key ||
    v.tracked !== true ||
    typeof v.stage !== "string" ||
    !stages.has(v.stage)
  )
    return null;
  const e = v.episodes as ProgressEpisodes | null;
  const date = v.releaseDate;
  // A long-running show can report more episodes imported than it tracks ("813 of 88"). That
  // count is never shown, but it still means the show isn't new.
  const inLibrary = v.type === "tv" && (e?.imported ?? 0) > 0;
  const started = inLibrary || (v.type === "tv" && (e?.total ?? 0) > 0);
  return [
    key,
    {
      mediaType: v.type as string,
      stage: v.stage,
      detail: typeof v.detail === "string" ? v.detail : null,
      stale: v.stale === true,
      releaseDate: isCalendarDay(date) ? date : null,
      episodes:
        v.type === "tv" &&
        e?.total != null &&
        e.imported != null &&
        Number.isSafeInteger(e.total) &&
        Number.isSafeInteger(e.imported) &&
        e.imported >= 0 &&
        e.total >= e.imported
          ? { imported: e.imported, total: e.total }
          : null,
      ...(started ? { started } : null),
      ...(inLibrary ? { inLibrary } : null),
    },
  ];
}

export interface TitleStatus {
  badge: string;
  detail: string;
  blocked: boolean;
  /** A blocked request that waits for a release: what the title page says instead. */
  waiting?: { heading: string; detail: string | null };
}

/**
 * The title page's box. Blocked, it stands in for the Request button, so its heading says why it
 * can't be pressed. The viewer's own request is never blocked.
 */
export function titleNotice(
  status: TitleStatus,
  own: boolean,
  t: (key: string) => string,
): { blocked: boolean; heading: string | null; detail: string | null } {
  if (own || !status.blocked)
    return { blocked: false, heading: null, detail: status.detail };
  return {
    blocked: true,
    ...(status.waiting ?? {
      heading: t("request_status.detail.already_on_the_way"),
      detail: status.detail,
    }),
  };
}

export function titleStatus(
  progress: TitleProgress,
  canRequest: boolean,
  t: (key: string, params?: Text["params"]) => string,
  fmt: Pick<RowFormat, "releaseOn">,
  nowMs: number,
): TitleStatus {
  const { stage, detail, episodes, stale } = progress;
  const label = recordStageLabel(progress);
  let badge = t(label.key, label.params);
  let line: string | undefined;
  const release =
    stage !== "waiting"
      ? null
      : detail === "no_release_found_yet"
        ? noReleaseYet()
        : detail === "not_released_yet"
          ? releaseWording(progress, nowMs, fmt, "title")
          : null;
  if (release) {
    badge = t(release.status.key, release.status.params);
    // Out but not found needs explaining; a date already says it all.
    if (release.kind === "no_release") line = t(release.detail.key);
  } else if (stage === "ready") {
    badge = t("request_status.status.ready_to_watch");
  } else if (detail === "download_failed_retrying") {
    line = `${badge} · ${t("request_status.detail.replacement_download")}`;
  }
  const count =
    episodes?.imported != null &&
    (episodes.total ?? 0) > 0 &&
    episodes.imported <= (episodes.total as number)
      ? t("request_status.progress.episodes", {
          imported: episodes.imported,
          total: episodes.total as number,
        })
      : null;
  const withContext = (text: string) => {
    const full = count ? `${text} · ${count}` : text;
    return stale
      ? t("request_status.detail.with_last_known", { detail: full })
      : full;
  };
  const blocked = !canRequest && stage !== "ready";
  return {
    badge: withContext(badge),
    detail: withContext(line ?? badge),
    blocked,
    ...(blocked && release
      ? {
          waiting: {
            heading: t("request_status.detail.already_requested", {
              status: badge,
            }),
            // Only what the heading doesn't say already.
            detail:
              [
                line,
                count,
                stale && t("request_status.detail.last_known_status"),
              ]
                .filter(Boolean)
                .join(" · ") || null,
          },
        }
      : null),
  };
}
