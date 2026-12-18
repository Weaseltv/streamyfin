import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { Image } from "expo-image";
import { memo, useMemo } from "react";
import { View } from "react-native";
import { SvgXml } from "react-native-svg";
import { Text } from "@/components/common/Text";
import { Sizes } from "@/constants/neon";
import { PROVIDER_WORDMARK_SVGS } from "./providerWordmarks";

/** The header wordmark's tint, as on the TV (`StreamingProviderHeader.kt`): Hallmark too, unlike the poster. */
const HEADER_TINTED = new Set([
  "netflix",
  "hulu",
  "prime_video",
  "amc",
  "mgm",
  "britbox",
  "crunchyroll",
  "hallmark",
]);

const LOGO_HEIGHT = 64;

const CONTAINER_STYLE = {
  flexDirection: "row",
  alignItems: "center",
  gap: 12,
  paddingHorizontal: Sizes.gutter,
  paddingTop: 14,
} as const;

const TEXT_COLUMN_STYLE = { flex: 1 } as const;
const OVERVIEW_STYLE = { marginTop: 4 } as const;
const LOGO_CONTAINER_STYLE = { width: "42%", height: LOGO_HEIGHT } as const;
const LOGO_IMAGE_STYLE = { width: "100%", height: LOGO_HEIGHT } as const;
const FALLBACK_WORDMARK = require("@/assets/images/provider-wordmarks/amc.png");

/**
 * A streaming service page's header, as on WeaselPlex TV
 * (`CollectionDetailsHeader.kt`): the title and the collection's overview
 * (two lines, without " in WeaselPlex") on the left, the service's wordmark on
 * the right.
 */
export const StreamingServiceHeader: React.FC<{
  collection: BaseItemDto;
  wordmark: string;
  brand: string;
}> = memo(function StreamingServiceHeader({ collection, wordmark, brand }) {
  const xml = useMemo(() => {
    const svg = PROVIDER_WORDMARK_SVGS[wordmark];
    // The poster's tint rules, plus Hallmark in its brand colour
    return svg && wordmark === "hallmark"
      ? svg.replace(/#FFFFFF/gi, brand)
      : svg;
  }, [wordmark, brand]);

  const overview = useMemo(
    () => collection.Overview?.replace(" in WeaselPlex", "").trim(),
    [collection.Overview],
  );

  return (
    <View style={CONTAINER_STYLE}>
      <View style={TEXT_COLUMN_STYLE}>
        <Text variant='section' accent='#FFFFFF' numberOfLines={2}>
          {collection.Name}
        </Text>
        {overview ? (
          <Text
            variant='body'
            accent='#FFFFFF'
            numberOfLines={2}
            style={OVERVIEW_STYLE}
          >
            {overview}
          </Text>
        ) : null}
      </View>
      <View style={LOGO_CONTAINER_STYLE}>
        {xml ? (
          <SvgXml xml={xml} width='100%' height={LOGO_HEIGHT} />
        ) : (
          <Image
            source={FALLBACK_WORDMARK}
            style={LOGO_IMAGE_STYLE}
            contentFit='contain'
            cachePolicy='memory-disk'
            transition={0}
            tintColor={HEADER_TINTED.has(wordmark) ? brand : undefined}
          />
        )}
      </View>
    </View>
  );
});
