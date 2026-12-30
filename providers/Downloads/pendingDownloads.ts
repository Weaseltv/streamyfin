import type {
  BaseItemDto,
  MediaSourceInfo,
} from "@jellyfin/sdk/lib/generated-client/models";
import { Directory, File, Paths } from "expo-file-system";
import type { Bitrate } from "@/components/BitrateSelector";
import type { DownloadActivityMetadata } from "@/modules/background-downloader";
import { recordForDownloadEvent } from "@/utils/downloadEventIdentity";
import { storage } from "@/utils/mmkv";
import { addDownloadedItem } from "./database";
import type { DownloadedItem, MediaTimeSegment, TrickPlayData } from "./types";

/**
 * Persisted record of an in-flight download, written at enqueue time and removed on completion.
 *
 * This is what lets a download survive the death of the JS runtime. The native layer keeps
 * transferring after the app is killed and moves the file into place on relaunch, but the
 * downloads database entry used to be assembled from in-memory React state — so a download that
 * finished while JS was dead produced a file on disk the app never learned about. Everything the
 * final `DownloadedItem` needs is known at enqueue time except the file size, which is read from
 * the file itself; persisting it here makes completion bookkeeping possible at any later point,
 * including a cold start (see `useDownloadReconciliation`).
 */
export interface PendingDownload {
  /** Jellyfin item id; the record key, and how native events are correlated back. */
  itemId: string;
  /** `queued` until the native started event fires, then `downloading`. */
  status: "queued" | "downloading" | "failed";
  /** Non-secret source/settings identity; matching retries retain Android's partial. */
  resumeKey?: string;
  enqueuedAt: string;
  /** Native task id, known once the download actually starts. */
  taskId?: number;
  inputUrl: string;
  /**
   * File name inside the app Documents directory. Deliberately never an absolute path — the iOS
   * container path changes between app updates, so absolute paths go stale.
   */
  videoFileName: string;
  item: BaseItemDto;
  mediaSource: MediaSourceInfo;
  maxBitrate: Bitrate;
  deviceId: string;
  trickPlayData?: TrickPlayData;
  introSegments?: MediaTimeSegment[];
  creditSegments?: MediaTimeSegment[];
  audioStreamIndex?: number;
  subtitleStreamIndex?: number;
  /** Who started it; `item.UserData` is their watched mark and position. */
  progressUserId?: string;
  /** Metadata originally handed to native; reused when re-enqueueing after a relaunch. */
  activityMetadata?: DownloadActivityMetadata;
}

const PENDING_DOWNLOADS_KEY = "downloads.pending.v1.json";

// In-memory cache invalidated on every write so progress events (every 500ms)
// and reconciliation lookups don't repeatedly JSON.parse MMKV.
let cachedRecords: Record<string, PendingDownload> | null = null;
let cachedList: PendingDownload[] | null = null;

function readAll(): Record<string, PendingDownload> {
  if (cachedRecords !== null) {
    return cachedRecords;
  }
  const raw = storage.getString(PENDING_DOWNLOADS_KEY);
  if (!raw) {
    cachedRecords = {};
    return cachedRecords;
  }
  try {
    cachedRecords = JSON.parse(raw) as Record<string, PendingDownload>;
    return cachedRecords;
  } catch {
    cachedRecords = {};
    return cachedRecords;
  }
}

function writeAll(records: Record<string, PendingDownload>): void {
  cachedRecords = null;
  cachedList = null;
  storage.set(PENDING_DOWNLOADS_KEY, JSON.stringify(records));
  cachedRecords = records;
}

export function getPendingDownloads(): PendingDownload[] {
  if (cachedList === null) {
    cachedList = Object.values(readAll());
  }
  return cachedList;
}

export function getPendingDownloadForEvent(nativeItemId: string | undefined) {
  return recordForDownloadEvent(getPendingDownloads(), nativeItemId);
}

export function getPendingDownload(
  itemId: string,
): PendingDownload | undefined {
  return readAll()[itemId];
}

export function savePendingDownload(record: PendingDownload): void {
  writeAll({ ...readAll(), [record.itemId]: record });
}

export function updatePendingDownload(
  itemId: string,
  patch: Partial<PendingDownload>,
): void {
  const records = readAll();
  const existing = records[itemId];
  if (!existing) return;
  writeAll({ ...records, [itemId]: { ...existing, ...patch } });
}

export function removePendingDownload(itemId: string): void {
  const records = readAll();
  if (!(itemId in records)) return;
  const next = { ...records };
  delete next[itemId];
  writeAll(next);
}

/** URI of the video file a pending download writes to (derived, never stored). */
export function pendingDownloadFileUri(record: PendingDownload): string {
  return new File(Paths.document, record.videoFileName).uri;
}

/** Clean attempt-owned assets; failed videos remain resumable until retry or dismissal. */
export function cleanupPendingRecordFiles(
  record: PendingDownload,
  keepVideo = false,
): void {
  const remove = (entry: File | Directory) => {
    try {
      if (entry.exists) entry.delete();
    } catch {
      /* Best effort own paths only. */
    }
  };
  if (!keepVideo) {
    for (const suffix of ["", ".part", ".part.json"])
      remove(new File(Paths.document, `${record.videoFileName}${suffix}`));
  }
  if (record.trickPlayData?.path) {
    const name = record.trickPlayData.path.replace(/\/$/, "").split("/").pop();
    if (name) remove(new Directory(Paths.document, name));
  }
  for (const stream of record.mediaSource.MediaStreams ?? []) {
    if (stream.Type !== "Subtitle" || !stream.DeliveryUrl?.startsWith("file:"))
      continue;
    const name = stream.DeliveryUrl.split("/").pop();
    if (name) remove(new File(Paths.document, name));
  }
}

/**
 * Turns a pending record into a permanent downloads-database entry and removes the record.
 *
 * `isTranscoded` can be passed when the live progress events already told us (no Content-Length);
 * after a relaunch that signal is gone and the presence of a TranscodingUrl is the fallback.
 */
export function finalizePendingDownload(
  record: PendingDownload,
  videoFileSize: number,
  isTranscoded?: boolean,
): DownloadedItem {
  const downloadedItem: DownloadedItem = {
    item: record.item,
    mediaSource: record.mediaSource,
    videoFilePath: pendingDownloadFileUri(record),
    videoFileSize,
    videoFileName: record.videoFileName,
    trickPlayData: record.trickPlayData,
    introSegments: record.introSegments,
    creditSegments: record.creditSegments,
    userData: {
      audioStreamIndex: record.audioStreamIndex ?? 0,
      subtitleStreamIndex: record.subtitleStreamIndex ?? -1,
      isTranscoded: isTranscoded ?? !!record.mediaSource.TranscodingUrl,
    },
    progressUserId: record.progressUserId,
  };

  addDownloadedItem(downloadedItem);
  removePendingDownload(record.itemId);

  return downloadedItem;
}
