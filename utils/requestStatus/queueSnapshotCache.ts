/**
 * Per-`scopeKey` verified request queue snapshot + TV season fingerprint cache.
 *
 * Plan 5.3 Rule 3 (NON-NEGOTIABLE):
 * - NEVER read or display before `RequestStatusCoordinator`'s `verify()` confirms
 *   ownership (`queue.verified === true`).
 * - Every read verifies BOTH `scopeKey` AND `expectedSeerrUserId` (and every item's
 *   `requestedBy.id === expectedSeerrUserId`).
 * - Wiped on sign-out, account switch, confirmed kid profile, or identity mismatch.
 *
 * Hydrating verified snapshots feeds `previous` into `syncOwnRequests`, letting its
 * unchanged-READY check skip redundant `/api/v1/request/{id}` calls for unchanged
 * READY TV shows while painting last-known rows immediately after verification.
 *
 * Pure module: storage is injected so unit tests run under `bun test` without
 * React Native or MMKV.
 */
import type {
  OwnRequest,
  RequestStage,
  RequestStageKind,
  RequestStatusItem,
} from "./types";

export const QUEUE_SNAPSHOT_PREFIX = "request_queue_snapshot_v1|";
export const QUEUE_SNAPSHOT_MAX_ITEMS = 250;
export const QUEUE_SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface QueueSnapshotStorage {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove?: (key: string) => void;
  delete?: (key: string) => void;
  getAllKeys?: () => string[];
}

export interface QueueSnapshot {
  v: 1;
  scopeKey: string;
  seerrUserId: number;
  savedAt: number;
  syncComplete: boolean;
  items: RequestStatusItem[];
}

const VALID_STAGE_KINDS = new Set<RequestStageKind>([
  "WAITING_APPROVAL",
  "WAITING_LIBRARY",
  "DOWNLOADING",
  "ADDING",
  "READY",
  "PARTIAL",
  "FAILED",
  "CHECKING",
  "UNRELEASED",
]);

const writtenKeysByStorage = new WeakMap<QueueSnapshotStorage, Set<string>>();

export const queueSnapshotKey = (scopeKey: string): string =>
  `${QUEUE_SNAPSHOT_PREFIX}${scopeKey}`;

function removeKey(storage: QueueSnapshotStorage, key: string): void {
  try {
    if (typeof storage.remove === "function") {
      storage.remove(key);
    } else if (typeof storage.delete === "function") {
      storage.delete(key);
    } else {
      storage.set(key, "");
    }
  } catch {
    // Best-effort cleanup.
  }
}

function isValidStage(stage: unknown): stage is RequestStage {
  if (!stage || typeof stage !== "object" || Array.isArray(stage)) return false;
  const s = stage as Partial<RequestStage>;
  return (
    typeof s.kind === "string" &&
    VALID_STAGE_KINDS.has(s.kind as RequestStageKind) &&
    !!s.label &&
    typeof s.label.key === "string" &&
    typeof s.signature === "string" &&
    typeof s.notify === "boolean" &&
    typeof s.downloadObserved === "boolean"
  );
}

function isValidOwnRequest(
  request: unknown,
  expectedSeerrUserId: number,
): request is OwnRequest {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return false;
  }
  const r = request as Partial<OwnRequest>;
  return (
    typeof r.id === "number" &&
    Number.isSafeInteger(r.id) &&
    r.id > 0 &&
    typeof r.status === "number" &&
    (r.type === "movie" || r.type === "tv") &&
    r.requestedBy?.id === expectedSeerrUserId
  );
}

function stripItemForSnapshot(item: RequestStatusItem): RequestStatusItem {
  // Public TMDB metadata lives in `rowMetadataCache`; don't duplicate it here.
  return {
    request: item.request,
    stage: item.stage,
    fresh: item.fresh,
    availabilityDate: item.availabilityDate ?? null,
  };
}

/**
 * Read a verified snapshot for `(scopeKey, expectedSeerrUserId)`.
 * Call ONLY after `RequestStatusCoordinator.verify()` confirms ownership.
 */
export function readQueueSnapshot(
  storage: QueueSnapshotStorage,
  scopeKey: string,
  expectedSeerrUserId: number,
  now = Date.now(),
): QueueSnapshot | null {
  if (!scopeKey || !Number.isSafeInteger(expectedSeerrUserId)) return null;
  try {
    const raw = storage.getString(queueSnapshotKey(scopeKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<QueueSnapshot>;
    if (
      parsed?.v !== 1 ||
      parsed.scopeKey !== scopeKey ||
      parsed.seerrUserId !== expectedSeerrUserId ||
      typeof parsed.savedAt !== "number" ||
      !Number.isFinite(parsed.savedAt) ||
      now - parsed.savedAt > QUEUE_SNAPSHOT_TTL_MS ||
      !Array.isArray(parsed.items)
    ) {
      return null;
    }

    const items: RequestStatusItem[] = [];
    for (const rawItem of parsed.items) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const candidate = rawItem as Partial<RequestStatusItem>;
      if (
        !isValidOwnRequest(candidate.request, expectedSeerrUserId) ||
        !isValidStage(candidate.stage)
      ) {
        continue;
      }
      // Keep READY rows fresh when they were fresh at save time so `syncOwnRequests`
      // can reuse unchanged TV season fingerprints; non-READY rows display as last
      // known until live sync refreshes them.
      const fresh =
        candidate.stage.kind === "READY" ? candidate.fresh === true : false;
      items.push({
        request: candidate.request,
        stage: candidate.stage,
        fresh,
        metadata: null,
        availabilityDate:
          typeof candidate.availabilityDate === "string"
            ? candidate.availabilityDate
            : null,
      });
    }

    return {
      v: 1,
      scopeKey,
      seerrUserId: expectedSeerrUserId,
      savedAt: parsed.savedAt,
      syncComplete: parsed.syncComplete === true,
      items,
    };
  } catch {
    return null;
  }
}

export function writeQueueSnapshot(
  storage: QueueSnapshotStorage,
  scopeKey: string,
  seerrUserId: number,
  items: readonly RequestStatusItem[],
  syncComplete: boolean,
  now = Date.now(),
): void {
  if (!scopeKey || !Number.isSafeInteger(seerrUserId)) return;
  const ownItems = items
    .filter((i) => i.request.requestedBy?.id === seerrUserId)
    .slice(0, QUEUE_SNAPSHOT_MAX_ITEMS)
    .map(stripItemForSnapshot);
  const snapshot: QueueSnapshot = {
    v: 1,
    scopeKey,
    seerrUserId,
    savedAt: now,
    syncComplete,
    items: ownItems,
  };
  const key = queueSnapshotKey(scopeKey);
  try {
    storage.set(key, JSON.stringify(snapshot));
    let tracked = writtenKeysByStorage.get(storage);
    if (!tracked) {
      tracked = new Set();
      writtenKeysByStorage.set(storage, tracked);
    }
    tracked.add(key);
  } catch {
    // Snapshot persistence is best-effort.
  }
}

export function clearQueueSnapshot(
  storage: QueueSnapshotStorage,
  scopeKey: string,
): void {
  if (!scopeKey) return;
  const key = queueSnapshotKey(scopeKey);
  removeKey(storage, key);
  writtenKeysByStorage.get(storage)?.delete(key);
}

/** Wipe every persisted queue snapshot (logout, account switch, kid profile, mismatch). */
export function clearAllQueueSnapshots(storage: QueueSnapshotStorage): void {
  const keys = new Set<string>(writtenKeysByStorage.get(storage) ?? []);
  try {
    for (const k of storage.getAllKeys?.() ?? []) {
      if (k.startsWith(QUEUE_SNAPSHOT_PREFIX)) keys.add(k);
    }
  } catch {
    // Fall back to tracked keys.
  }
  for (const key of keys) {
    removeKey(storage, key);
  }
  writtenKeysByStorage.get(storage)?.clear();
}
