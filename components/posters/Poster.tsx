import { memo, useMemo } from "react";
import { Platform, View } from "react-native";
import { Image } from "@/components/common/ServerImage";
import { NeonBoard } from "@/constants/Colors";

type PosterProps = {
  id?: string | null;
  url?: string | null;
  showProgress?: boolean;
  blurhash?: string | null;
};

const EMPTY_STYLE = {
  aspectRatio: "10/15",
  borderWidth: 1,
  borderColor: NeonBoard.line,
  backgroundColor: NeonBoard.card2,
} as const;

const CONTAINER_STYLE = {
  overflow: "hidden",
  borderWidth: 1,
  borderColor: NeonBoard.line,
} as const;

const IMAGE_STYLE = {
  aspectRatio: "10/15",
} as const;

const DEFAULT_TRANSITION = Platform.isTV ? undefined : 0;
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;

const Poster = memo<PosterProps>(function Poster({ id, url, blurhash }) {
  const placeholder = useMemo(
    () => (blurhash ? { blurhash } : null),
    [blurhash],
  );
  const source = useMemo(() => (url ? { uri: url } : null), [url]);

  if (!id && !url) return <View style={EMPTY_STYLE} />;

  return (
    <View style={CONTAINER_STYLE}>
      <Image
        placeholder={placeholder}
        recyclingKey={id ?? url ?? undefined}
        id={id!}
        source={source}
        cachePolicy='memory-disk'
        decodeFormat={ANDROID_DECODE_FORMAT}
        transition={DEFAULT_TRANSITION}
        contentFit='cover'
        style={IMAGE_STYLE}
      />
    </View>
  );
});

export default Poster;
