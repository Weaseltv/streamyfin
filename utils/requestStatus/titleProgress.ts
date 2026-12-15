import { MediaStatus } from "../jellyseerr/server/constants/media";
import { liveRecordFor } from "./activityRow";
import { recordStageLabel } from "./progressRecord";
import type {
  ProgressEpisodes,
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

/** Use the same identity, quality and season checks as My Requests. Prefer HD when both match. */
export function liveTitles(
  items: readonly RequestStatusItem[],
  records: ReadonlyMap<number, RequestProgressRecord>,
  viewer: number | null,
  stale: boolean,
) {
  const result = new Map<TitleKey, TitleProgress>();
  for (const item of items) {
    const record = liveRecordFor(item, records, viewer);
    if (!record) continue;
    const key = titleKey(record.mediaType, record.tmdbId);
    if (!key || (record.is4k && result.has(key))) continue;
    result.set(key, {
      stage: record.stage,
      detail: record.detail,
      episodes: record.episodes,
      releaseDate: item.availabilityDate,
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
  > {
  releaseDate?: string | null;
}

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
  return [
    key,
    {
      stage: v.stage,
      detail: typeof v.detail === "string" ? v.detail : null,
      stale: v.stale === true,
      releaseDate:
        typeof date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date))
          ? date
          : null,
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
    },
  ];
}

export interface TitleStatus {
  badge: string;
  detail: string;
  blocked: boolean;
}

export function titleStatus(
  progress: TitleProgress,
  canRequest: boolean,
  t: (key: string, params?: Text["params"]) => string,
  releaseOn: (day: string) => string,
): TitleStatus {
  const { stage, detail, releaseDate, episodes, stale } = progress;
  const label = recordStageLabel(progress);
  let badge = t(label.key, label.params);
  let line: string | undefined;
  if (stage === "waiting" && detail === "no_release_found_yet") {
    badge = t("request_status.status.no_release_yet");
    line = t("request_status.detail.no_release_found_yet");
  } else if (stage === "waiting" && detail === "not_released_yet") {
    badge = releaseDate
      ? t("request_status.status.not_out_yet", { date: releaseOn(releaseDate) })
      : t("request_status.status.not_out_yet_undated");
  } else if (stage === "ready") {
    badge = t("request_status.status.ready_to_watch");
  } else if (detail === "download_failed_retrying") {
    line = `${badge} · ${t("request_status.detail.replacement_download")}`;
  }
  const withContext = (text: string) => {
    if (episodes?.imported != null && episodes.total != null) {
      text += ` · ${t("request_status.progress.episodes", {
        imported: episodes.imported,
        total: episodes.total,
      })}`;
    }
    return stale
      ? t("request_status.detail.with_last_known", { detail: text })
      : text;
  };
  return {
    badge: withContext(badge),
    detail: withContext(line ?? badge),
    blocked: !canRequest && stage !== "ready",
  };
}
