import { Ionicons } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type { ImageProps, ImageSource } from "expo-image";
import { useAtomValue } from "jotai";
import { memo, useCallback, useMemo, useState } from "react";
import { Platform, View, type ViewProps } from "react-native";
import { Image } from "@/components/common/ServerImage";
import { apiAtom } from "@/providers/JellyfinProvider";
import { getItemImage } from "@/utils/getItemImage";

interface Props extends ImageProps {
  item: BaseItemDto;
  variant?:
    | "Primary"
    | "Backdrop"
    | "ParentBackdrop"
    | "ParentLogo"
    | "Logo"
    | "AlbumPrimary"
    | "SeriesPrimary"
    | "Screenshot"
    | "Thumb";
  quality?: number;
  width?: number;
  onError?: () => void;
}

const FULL_STYLE = {
  width: "100%",
  height: "100%",
} as const;

const FALLBACK_ICON_STYLE = { opacity: 0.4 } as const;

const DEFAULT_TRANSITION = Platform.isTV ? 300 : 0;

export const ItemImage = memo<Props>(function ItemImage({
  item,
  variant = "Primary",
  quality = 90,
  width = 1000,
  transition = DEFAULT_TRANSITION,
  style,
  onError,
  ...props
}) {
  const api = useAtomValue(apiAtom);
  const [failedUri, setFailedUri] = useState<string>();

  const source = useMemo(() => {
    if (!api) {
      return null;
    }
    return getItemImage({
      item,
      api,
      variant,
      quality,
      width,
    });
  }, [api, item, quality, variant, width]);

  // `blurhash` belongs to the placeholder only. expo-image reads any source
  // object carrying a `blurhash` key as a blurhash source and gives it that
  // hash's 16x16 size, so on Android Glide decoded the real 1000px artwork
  // down to 16x16 and the item page poster and backdrop stayed pixelated.
  const blurhash = source?.blurhash;
  const imageSource = useMemo<ImageSource | undefined>(() => {
    if (!source?.uri) return undefined;
    const { blurhash: _blurhash, ...rest } = source;
    return rest;
  }, [source]);

  const placeholder = useMemo(
    () => (blurhash ? { blurhash } : undefined),
    [blurhash],
  );

  const sourceUri = source?.uri;
  const handleError = useCallback(() => {
    setFailedUri(sourceUri);
    onError?.();
  }, [sourceUri, onError]);

  // return placeholder icon if no source
  if (!sourceUri || sourceUri === failedUri || !imageSource)
    return (
      <View
        {...(props as ViewProps)}
        style={style as ViewProps["style"]}
        className='flex flex-col items-center justify-center border border-neutral-800 bg-neutral-900'
      >
        <Ionicons
          name='image-outline'
          size={24}
          color='white'
          style={FALLBACK_ICON_STYLE}
        />
      </View>
    );

  const defaultDecodeFormat =
    Platform.OS === "android" && variant !== "Logo" && variant !== "ParentLogo"
      ? ("rgb" as const)
      : undefined;

  return (
    <Image
      cachePolicy='memory-disk'
      recyclingKey={`${item.Id ?? ""}:${variant}:${sourceUri}`}
      transition={transition}
      placeholder={placeholder}
      decodeFormat={defaultDecodeFormat}
      style={style ?? FULL_STYLE}
      // The whole source, not just its uri: getItemImage already resolved the
      // custom proxy auth headers for it.
      source={imageSource}
      {...props}
      onError={handleError}
    />
  );
});
