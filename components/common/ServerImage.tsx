import {
  Image as ExpoImage,
  type ImagePrefetchOptions,
  type ImageProps,
  type ImageSource,
} from "expo-image";
import { memo, useMemo } from "react";
import { Platform } from "react-native";
import { useHeadersForUrl } from "@/hooks/useHeadersForUrl";
import {
  getHeadersForUrl,
  getJellyfinHeadersForUrl,
  optionsWithOptionalHeaders,
} from "@/utils/customHeaders";

function serializeHeadersKey(headers?: Record<string, string>): string {
  if (!headers) return "";
  const entries = Object.entries(headers);
  if (entries.length === 0) return "";
  if (entries.length === 1) return `${entries[0][0]}=${entries[0][1]}`;
  return entries
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

const ServerImage = memo(function ServerImage({
  source,
  cachePolicy,
  placeholder,
  ...props
}: ImageProps) {
  const objectSource =
    source &&
    !Array.isArray(source) &&
    typeof source === "object" &&
    "uri" in source
      ? (source as ImageSource)
      : undefined;
  const uri = typeof source === "string" ? source : objectSource?.uri;

  // A source built by getItemImage already carries them; resolving again would
  // give two answers for the same image.
  const resolvedHeaders = useHeadersForUrl(
    objectSource?.headers ? undefined : uri,
  );

  const effectiveHeaders = objectSource?.headers ?? resolvedHeaders;
  const headersKey = serializeHeadersKey(effectiveHeaders);
  const cacheKey = objectSource?.cacheKey;

  // Stabilize plain `{ uri, headers?, cacheKey? }` objects (and string URIs
  // that need custom headers) strictly by primitive `[uri, headersKey, cacheKey]`
  // so fresh inline `source={{ uri }}` objects from parent re-renders do not
  // defeat ExpoImage's PureComponent check or trigger Fabric `view.reload()`.
  const isSimpleUriSource =
    (typeof source === "string" && Boolean(resolvedHeaders)) ||
    (objectSource !== undefined &&
      objectSource.width === undefined &&
      objectSource.height === undefined &&
      objectSource.blurhash === undefined &&
      objectSource.thumbhash === undefined &&
      objectSource.isAnimated === undefined &&
      objectSource.webMaxViewportWidth === undefined);

  const stableSimpleSource = useMemo<ImageSource | undefined>(() => {
    if (!isSimpleUriSource || !uri) return undefined;
    const next: ImageSource = { uri };
    if (effectiveHeaders) next.headers = effectiveHeaders;
    if (cacheKey !== undefined) next.cacheKey = cacheKey;
    return next;
    // headersKey encodes effectiveHeaders' exact key/value pairs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSimpleUriSource, uri, headersKey, cacheKey]);

  const sourceWithHeaders = useMemo(() => {
    if (isSimpleUriSource) {
      return stableSimpleSource;
    }
    if (!resolvedHeaders || !uri) return source;
    return typeof source === "string"
      ? { uri: source, headers: resolvedHeaders }
      : { ...(source as ImageSource), headers: resolvedHeaders };
  }, [isSimpleUriSource, stableSimpleSource, source, uri, resolvedHeaders]);

  // expo-image defaults to `.disk` on iOS, skipping the 128 MB RAM cache
  // configured in app/_layout.tsx. Default mobile images to `"memory-disk"`
  // while leaving TV builds (8 MB RAM cap) and explicit caller overrides alone.
  const effectiveCachePolicy = Platform.isTV
    ? cachePolicy
    : (cachePolicy ?? "memory-disk");

  // On Android, skip BlurHash placeholder objects so Glide does not spawn a
  // second concurrent BlurHash decode request + `mainHandler.postAtFrontOfQueue`
  // view swap on top of our solid `NeonBoard.card2` card backgrounds.
  const effectivePlaceholder =
    Platform.OS === "android" &&
    placeholder != null &&
    typeof placeholder === "object" &&
    !Array.isArray(placeholder) &&
    "blurhash" in placeholder
      ? undefined
      : placeholder;

  return (
    <ExpoImage
      source={sourceWithHeaders}
      cachePolicy={effectiveCachePolicy}
      placeholder={effectivePlaceholder}
      {...props}
    />
  );
});

/**
 * `Image.prefetch` with the headers configured for the Jellyfin server, so a
 * warm cache still works behind an access gateway.
 */
export async function prefetchServerImage(
  uri: string,
  jellyfinBaseUrl: string | null | undefined,
  cachePolicy: ImagePrefetchOptions["cachePolicy"] = "memory-disk",
): Promise<boolean> {
  const headers = getJellyfinHeadersForUrl(uri, jellyfinBaseUrl);
  return ExpoImage.prefetch(
    uri,
    headers ? { cachePolicy, headers } : { cachePolicy },
  );
}

/**
 * Drop-in replacement for expo-image's `<Image>` that attaches the custom proxy
 * auth headers configured for the server the image is hosted on (Cloudflare
 * Access, Pangolin, ...). Sources that don't belong to a configured server —
 * TMDB artwork, bundled assets, data URIs — are passed through untouched.
 *
 * Import this instead of `expo-image` for anything loaded from the Jellyfin or
 * Jellyseerr server; the props are expo-image's and its statics are carried
 * over, so only the import changes:
 *
 *     import { Image } from "@/components/common/ServerImage";
 *
 * `prefetch` is the one that behaves differently: it resolves the headers for
 * each URL, which the plain expo-image one cannot do.
 */
export const Image = Object.assign(ServerImage, {
  Image: ExpoImage.Image,
  clearDiskCache: ExpoImage.clearDiskCache,
  clearMemoryCache: ExpoImage.clearMemoryCache,
  configureCache: ExpoImage.configureCache,
  generateBlurhashAsync: ExpoImage.generateBlurhashAsync,
  generateThumbhashAsync: ExpoImage.generateThumbhashAsync,
  getCachePathAsync: ExpoImage.getCachePathAsync,
  loadAsync: ExpoImage.loadAsync,
  readFromCacheAsync: ExpoImage.readFromCacheAsync,
  writeToCacheAsync: ExpoImage.writeToCacheAsync,
  prefetch: async (
    urls: string | string[],
    options?: ImagePrefetchOptions,
  ): Promise<boolean> => {
    const results = await Promise.all(
      (Array.isArray(urls) ? urls : [urls]).map((url) =>
        ExpoImage.prefetch(
          url,
          optionsWithOptionalHeaders(options ?? {}, getHeadersForUrl(url, {})),
        ),
      ),
    );
    return results.every(Boolean);
  },
});
