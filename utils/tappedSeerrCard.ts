import { useRef } from "react";
import type { MediaType } from "@/utils/jellyseerr/server/constants/media";
import type Media from "@/utils/jellyseerr/server/entity/Media";

/**
 * The Seerr/Jellyseerr card a viewer tapped, kept in memory for the title or
 * person page that tap opens (phones).
 *
 * Kept strictly in dedicated 8-entry in-memory LRU maps — never written to
 * React Query cache or persisted to MMKV.
 *
 * Guardrail (Plan 5.3 Rule 8): `mediaInfo` on a title preview is strictly for
 * starting read-only progress checks (`useTitleProgress`) in parallel with
 * `movieDetails`/`tvDetails`. Never allow submitting a request solely from
 * `tappedSeerrCard.mediaInfo`; actionable request CTAs must come from server
 * `details` or a verified `ownRequest` in `requestQueueAtom`.
 */

export type TappedSeerrMediaType = MediaType | "movie" | "tv";

export type TappedSeerrMediaInfo =
  | Media
  | {
      status?: number | null;
      status4k?: number | null;
      mediaType?: string;
      tmdbId?: number | null;
      jellyfinMediaId?: string | null;
      jellyfinMediaId4k?: string | null;
    };

export interface TappedSeerrTitlePreview {
  id: number;
  mediaType: TappedSeerrMediaType;
  title?: string;
  releaseYear?: number;
  posterPath?: string;
  backdropPath?: string;
  overview?: string;
  voteAverage?: number;
  voteCount?: number;
  genreIds?: number[];
  mediaInfo?: TappedSeerrMediaInfo;
  posterSrc?: string;
}

export interface TappedSeerrPersonPreview {
  id: number;
  name?: string;
  profilePath?: string;
  knownForDepartment?: string;
  posterSrc?: string;
}

const HELD_SEERR_CARDS = 8;
const heldTitles = new Map<string, TappedSeerrTitlePreview>();
const heldPeople = new Map<string, TappedSeerrPersonPreview>();

function normalizeMediaType(
  mediaType: TappedSeerrMediaType | string | null | undefined,
): "movie" | "tv" | null {
  if (mediaType === "movie" || mediaType === "tv") return mediaType;
  return null;
}

function normalizeId(id: number | string | null | undefined): number | null {
  if (id === null || id === undefined || id === "") return null;
  const numeric = typeof id === "number" ? id : Number(id);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric;
}

function titleCardKey(mediaType: "movie" | "tv", id: number): string {
  return `${mediaType}:${id}`;
}

function lruSet<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > HELD_SEERR_CARDS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/**
 * Store a display-only Seerr title preview in the 8-entry in-memory LRU.
 * Returns the scalar `card` URL param (`"${mediaType}:${id}"`), or undefined
 * if `id` or `mediaType` is invalid.
 */
export function holdTappedSeerrCard(
  preview: TappedSeerrTitlePreview,
): string | undefined {
  const mediaType = normalizeMediaType(preview.mediaType);
  const id = normalizeId(preview.id);
  if (!mediaType || id === null) return undefined;

  const normalized: TappedSeerrTitlePreview = { id, mediaType };
  if (preview.title) normalized.title = preview.title;
  if (
    typeof preview.releaseYear === "number" &&
    Number.isFinite(preview.releaseYear)
  ) {
    normalized.releaseYear = preview.releaseYear;
  }
  if (preview.posterPath) normalized.posterPath = preview.posterPath;
  if (preview.backdropPath) normalized.backdropPath = preview.backdropPath;
  if (preview.overview) normalized.overview = preview.overview;
  if (
    typeof preview.voteAverage === "number" &&
    Number.isFinite(preview.voteAverage)
  ) {
    normalized.voteAverage = preview.voteAverage;
  }
  if (
    typeof preview.voteCount === "number" &&
    Number.isFinite(preview.voteCount)
  ) {
    normalized.voteCount = preview.voteCount;
  }
  if (Array.isArray(preview.genreIds)) {
    normalized.genreIds = [...preview.genreIds];
  }
  if (preview.mediaInfo !== undefined && preview.mediaInfo !== null) {
    normalized.mediaInfo = preview.mediaInfo;
  }
  if (preview.posterSrc) normalized.posterSrc = preview.posterSrc;

  const key = titleCardKey(mediaType, id);
  lruSet(heldTitles, key, normalized);
  return key;
}

/**
 * Peek a held Seerr title preview without mutating LRU order.
 * If `cardParam` is supplied (including `null`), it must match `"${mediaType}:${id}"`.
 */
export function peekTappedSeerrCard(
  mediaType: TappedSeerrMediaType | string | null | undefined,
  id: number | string | null | undefined,
  cardParam?: string | null,
): TappedSeerrTitlePreview | undefined {
  const normalizedType = normalizeMediaType(mediaType);
  const numericId = normalizeId(id);
  if (!normalizedType || numericId === null) return undefined;
  const key = titleCardKey(normalizedType, numericId);
  if (cardParam !== undefined && cardParam !== key) return undefined;
  return heldTitles.get(key);
}

/**
 * Latch the tapped Seerr title preview for `(mediaType, id, cardParam)` while
 * `enabled` is true. Stable across re-renders (even after LRU eviction) and
 * reactive if route params update in place. Returns undefined when `cardParam`
 * is absent/mismatched or `enabled` is false.
 */
export function useTappedSeerrCard(
  mediaType: TappedSeerrMediaType | string | null | undefined,
  id: number | string | null | undefined,
  cardParam: string | string[] | null | undefined,
  enabled = true,
): TappedSeerrTitlePreview | undefined {
  const cardStr = Array.isArray(cardParam) ? cardParam[0] : cardParam;
  const normalizedType = normalizeMediaType(mediaType);
  const numericId = normalizeId(id);
  const takenRef = useRef<{
    mediaType: "movie" | "tv" | null;
    id: number | null;
    card: string | null | undefined;
    value: TappedSeerrTitlePreview | undefined;
  } | null>(null);

  if (!enabled || !cardStr) return undefined;

  if (
    !takenRef.current ||
    takenRef.current.mediaType !== normalizedType ||
    takenRef.current.id !== numericId ||
    takenRef.current.card !== cardStr
  ) {
    takenRef.current = {
      mediaType: normalizedType,
      id: numericId,
      card: cardStr,
      value: peekTappedSeerrCard(normalizedType, numericId, cardStr),
    };
  }

  return takenRef.current.value;
}

/**
 * Store a display-only Seerr person preview in the 8-entry in-memory LRU.
 * Returns the scalar `card` URL param (`String(id)`), or undefined if `id` is
 * invalid.
 */
export function holdTappedSeerrPerson(
  preview: TappedSeerrPersonPreview,
): string | undefined {
  const id = normalizeId(preview.id);
  if (id === null) return undefined;

  const normalized: TappedSeerrPersonPreview = { id };
  if (preview.name) normalized.name = preview.name;
  if (preview.profilePath) normalized.profilePath = preview.profilePath;
  if (preview.knownForDepartment) {
    normalized.knownForDepartment = preview.knownForDepartment;
  }
  if (preview.posterSrc) normalized.posterSrc = preview.posterSrc;

  const key = String(id);
  lruSet(heldPeople, key, normalized);
  return key;
}

/**
 * Peek a held Seerr person preview without mutating LRU order.
 * If `cardParam` is supplied (including `null`), it must match `String(id)`.
 */
export function peekTappedSeerrPerson(
  id: number | string | null | undefined,
  cardParam?: string | null,
): TappedSeerrPersonPreview | undefined {
  const numericId = normalizeId(id);
  if (numericId === null) return undefined;
  const key = String(numericId);
  if (cardParam !== undefined && cardParam !== key) return undefined;
  return heldPeople.get(key);
}

/**
 * Latch the tapped Seerr person preview for `(id, cardParam)` while `enabled`
 * is true. Stable across re-renders (even after LRU eviction) and reactive if
 * route params update in place. Returns undefined when `cardParam` is
 * absent/mismatched or `enabled` is false.
 */
export function useTappedSeerrPerson(
  id: number | string | null | undefined,
  cardParam: string | string[] | null | undefined,
  enabled = true,
): TappedSeerrPersonPreview | undefined {
  const cardStr = Array.isArray(cardParam) ? cardParam[0] : cardParam;
  const numericId = normalizeId(id);
  const takenRef = useRef<{
    id: number | null;
    card: string | null | undefined;
    value: TappedSeerrPersonPreview | undefined;
  } | null>(null);

  if (!enabled || !cardStr) return undefined;

  if (
    !takenRef.current ||
    takenRef.current.id !== numericId ||
    takenRef.current.card !== cardStr
  ) {
    takenRef.current = {
      id: numericId,
      card: cardStr,
      value: peekTappedSeerrPerson(numericId, cardStr),
    };
  }

  return takenRef.current.value;
}

/** Tests only: clear both Seerr preview LRU maps. */
export function clearTappedSeerrCards(): void {
  heldTitles.clear();
  heldPeople.clear();
}
