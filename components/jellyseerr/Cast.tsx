import { FlashList } from "@shopify/flash-list";
import type React from "react";
import { memo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import Animated from "react-native-reanimated";
import { useNearScreen } from "@/components/common/NearScreen";
import { Text } from "@/components/common/Text";
import PersonPoster from "@/components/jellyseerr/PersonPoster";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";

type CastMember = NonNullable<
  NonNullable<MovieDetails["credits"]>["cast"]
>[number];

const CastSeparator = () => <View className='w-2' />;
const CONTENT_STYLE = { paddingHorizontal: 16 };
const PLACEHOLDER_STYLE = { height: 210 };
const keyExtractor = (item: CastMember) => item?.id?.toString();

const CastSlide: React.FC<{ details?: MovieDetails | TvDetails } & ViewProps> =
  memo(function CastSlide({ details, ...props }) {
    const { t } = useTranslation();
    const cast = details?.credits?.cast;
    const hasCast = !!cast && cast.length > 0;
    const { ref, onLayout, near } = useNearScreen(hasCast);

    const renderItem = useCallback(
      ({ item }: { item: CastMember }) => (
        <PersonPoster
          id={item.id.toString()}
          posterPath={item.profilePath}
          name={item.name}
          subName={item.character}
        />
      ),
      [],
    );

    if (!hasCast) return null;

    return (
      <Animated.View
        ref={ref}
        onLayout={onLayout}
        collapsable={false}
        {...props}
      >
        <Text className='text-lg font-bold mb-2 px-4'>
          {t("jellyseerr.cast")}
        </Text>
        {near || Platform.isTV ? (
          <FlashList
            horizontal
            showsHorizontalScrollIndicator={false}
            data={cast}
            ItemSeparatorComponent={CastSeparator}
            keyExtractor={keyExtractor}
            contentContainerStyle={CONTENT_STYLE}
            renderItem={renderItem}
          />
        ) : (
          <View style={PLACEHOLDER_STYLE} />
        )}
      </Animated.View>
    );
  });

export default CastSlide;
