import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  FlashList,
  type FlashListProps,
  type FlashListRef,
} from "@shopify/flash-list";
import { useInfiniteQuery } from "@tanstack/react-query";
import { t } from "i18next";
import { useAtom } from "jotai";
import React, { useEffect, useMemo } from "react";
import { View, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {
  scrollListToStart,
  useHomeRowPosition,
} from "@/hooks/useHomeRowPosition";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { Button } from "../Button";
import { Loader } from "../Loader";
import { Text } from "./Text";

interface HorizontalScrollProps
  extends Omit<FlashListProps<BaseItemDto>, "renderItem" | "data" | "style"> {
  queryFn: ({
    pageParam,
  }: {
    pageParam: number;
    signal?: AbortSignal;
  }) => Promise<BaseItemDtoQueryResult | null>;
  queryKey: string[];
  initialData?: BaseItemDto[];
  renderItem: (item: BaseItemDto, index: number) => React.ReactNode;
  containerStyle?: ViewStyle;
  contentContainerStyle?: ViewStyle;
  loadingContainerStyle?: ViewStyle;
  height?: number;
  loading?: boolean;
  onSettled?: () => void;
}

export function InfiniteHorizontalScroll({
  queryFn,
  queryKey,
  initialData = [],
  renderItem,
  containerStyle,
  contentContainerStyle,
  loadingContainerStyle,
  loading = false,
  height = 164,
  onSettled,
  ...props
}: HorizontalScrollProps): React.ReactElement {
  const [api] = useAtom(apiAtom);
  const [user] = useAtom(userAtom);

  const animatedOpacity = useSharedValue(0);
  const animatedStyle1 = useAnimatedStyle(() => {
    return {
      opacity: withTiming(animatedOpacity.value, { duration: 250 }),
    };
  });

  const { data, fetchNextPage, hasNextPage, isError, isFetching, refetch } =
    useInfiniteQuery({
      queryKey,
      queryFn,
      staleTime: 60 * 1000, // 1 minute
      getNextPageParam: (lastPage, pages) => {
        if (
          !lastPage?.Items ||
          !lastPage?.TotalRecordCount ||
          lastPage?.TotalRecordCount === 0
        )
          return undefined;

        const totalItems = lastPage.TotalRecordCount;
        const accumulatedItems = pages.reduce(
          (acc, curr) => acc + (curr?.Items?.length || 0),
          0,
        );

        if (accumulatedItems < totalItems) {
          return lastPage?.Items?.length * pages.length;
        }
        return undefined;
      },
      initialPageParam: 0,
      enabled: !!api && !!user?.Id,
    });

  const flatData = useMemo(() => {
    return (
      (data?.pages.flatMap((p) => p?.Items).filter(Boolean) as BaseItemDto[]) ||
      []
    );
  }, [data]);

  const rowPosition = useHomeRowPosition<FlashListRef<BaseItemDto>>(
    JSON.stringify(queryKey),
    flatData.map((item) => item.Id ?? ""),
    scrollListToStart,
    data?.pages.length ?? 0,
  );

  useEffect(() => {
    if (data) {
      animatedOpacity.value = 1;
    }
  }, [data]);

  const settledRef = React.useRef(false);
  useEffect(() => {
    if (!settledRef.current && (data !== undefined || isError)) {
      settledRef.current = true;
      onSettled?.();
    }
  }, [data, isError, onSettled]);

  if ((data === undefined || data === null) && isError) {
    return (
      <View style={[{ padding: 16, gap: 8 }, loadingContainerStyle]}>
        <Text variant='meta' muted>
          {t("home.section_failed")}
        </Text>
        <Button variant='border' loading={isFetching} onPress={() => refetch()}>
          {t("home.retry")}
        </Button>
      </View>
    );
  }
  if (data === undefined || data === null || loading) {
    return (
      <View
        style={[
          {
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
          },
          loadingContainerStyle,
        ]}
      >
        <Loader />
      </View>
    );
  }

  return (
    <Animated.View style={[containerStyle, animatedStyle1]}>
      {isError && (
        <Button variant='border' loading={isFetching} onPress={() => refetch()}>
          {t("home.retry")}
        </Button>
      )}
      <FlashList
        ref={rowPosition.ref}
        onLoad={rowPosition.onReady}
        onContentSizeChange={rowPosition.flush}
        maintainVisibleContentPosition={
          rowPosition.home ? { disabled: true } : undefined
        }
        data={flatData}
        renderItem={({ item, index }) => (
          <View style={{ marginRight: 10 }}>{renderItem(item, index)}</View>
        )}
        horizontal
        onEndReached={() => {
          if (hasNextPage) {
            fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.5}
        contentContainerStyle={{
          paddingHorizontal: 16,
          ...contentContainerStyle,
        }}
        showsHorizontalScrollIndicator={false}
        ListEmptyComponent={
          <View className='flex-1 justify-center items-center'>
            <Text variant='meta' muted className='text-center'>
              {t("item_card.no_data_available")}
            </Text>
          </View>
        }
        {...props}
      />
    </Animated.View>
  );
}
