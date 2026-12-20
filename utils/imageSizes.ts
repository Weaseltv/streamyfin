import * as ReactNative from "react-native";

/**
 * Request widths we will ask the server for. Bucketing keeps the URL — and so
 * the cache key — stable across devices whose densities differ slightly, rather
 * than minting a distinct image per exact pixel width.
 */
const BUCKETS = [64, 96, 128, 192, 256, 320, 384, 512, 640, 768, 1000];

/** Canonical JPEG quality for mobile posters and episode thumbnails. */
export const POSTER_QUALITY = 80;
/** Canonical JPEG quality for mobile backdrops and title headers. */
export const BACKDROP_QUALITY = 85;

/**
 * Server image width for something drawn at `displayWidth` points.
 *
 * The default everywhere used to be a flat 1000px regardless of display size,
 * so a 44pt channel logo pulled the same artwork as a full-bleed backdrop.
 * Modest oversampling is deliberate: it keeps images crisp on a 3× screen
 * without paying for the full source resolution. On Android phones, cap DPR
 * at 2.5× to cut JPEG transfer & decode 35–50% on 3×–3.75× panels while
 * staying sharp.
 */
export const imageWidthFor = (displayWidth: number): number => {
  const rawDpr = ReactNative.PixelRatio.get();
  const platform = ReactNative.Platform;
  const effectiveDpr =
    platform?.OS === "android" && !platform?.isTV
      ? Math.min(rawDpr, 2.5)
      : rawDpr;
  const physical = Math.ceil(displayWidth * effectiveDpr);
  return BUCKETS.find((bucket) => bucket >= physical) ?? BUCKETS.at(-1)!;
};

/**
 * Named widths for the recurring small artwork. Anything larger should call
 * `imageWidthFor` with its own measured width.
 */
export const ImageWidths = {
  /** Live TV channel and guide logos, drawn at ~44pt. */
  channelLogo: imageWidthFor(44),
  /** Cast/crew and artist avatars. */
  avatar: imageWidthFor(80),
  /** Small poster rails (Sizes.posterSmall.w = 116). */
  posterSmall: imageWidthFor(116),
  /**
   * Canonical mobile portrait poster width shared across Home rails, Library
   * grids, Collections, Watchlist, Search, and Movie/Series detail pages so
   * tapping any card hits RAM cache in 0ms (384px on 3x iPhone, 256px on 2x).
   */
  posterCanonical: imageWidthFor(116),
  /** Standard poster (Sizes.poster.w = 132). */
  poster: imageWidthFor(132),
  /** Canonical episode still thumbnail width (384px on 3x iPhone, 256px on 2x). */
  episodeThumb: imageWidthFor(128),
  /** Landscape thumbnails (Sizes.thumb.w = 212). */
  thumb: imageWidthFor(212),
} as const;

export interface JellyfinImageUrlOptions {
  basePath: string;
  itemId: string;
  imageType: "Primary" | "Backdrop" | "Backdrop/0" | "Thumb" | "Logo";
  quality?: number | null;
  tag?: string | null;
  width?: number | null;
  fillWidth?: number | null;
  fillHeight?: number | null;
}

/**
 * Deterministic Jellyfin image URL serializer shared across the image pipeline.
 * Always emits parameters in canonical `?quality=...&tag=...&width=...` order
 * (with optional explicit `fillWidth`/`fillHeight` preserved when requested),
 * and omits absent/empty `tag` so we never serialize `tag=undefined` or `tag=`.
 */
export function buildJellyfinImageUrl({
  basePath,
  itemId,
  imageType,
  quality,
  tag,
  width,
  fillWidth,
  fillHeight,
}: JellyfinImageUrlOptions): string {
  const params = new URLSearchParams();
  if (quality != null && quality > 0) {
    params.set("quality", String(quality));
  }
  if (tag) {
    params.set("tag", tag);
  }
  if (width != null && width > 0) {
    params.set("width", String(width));
  }
  if (fillWidth != null && fillWidth > 0) {
    params.set("fillWidth", String(fillWidth));
  }
  if (fillHeight != null && fillHeight > 0) {
    params.set("fillHeight", String(fillHeight));
  }
  const query = params.toString();
  return query
    ? `${basePath}/Items/${itemId}/Images/${imageType}?${query}`
    : `${basePath}/Items/${itemId}/Images/${imageType}`;
}
