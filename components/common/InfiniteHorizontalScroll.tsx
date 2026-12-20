import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  FlashList,
  type FlashListProps,
  type FlashListRef,
} from "@shopify/flash-list";
import { type InfiniteData, useInfiniteQuery } from "@tanstack/react-query";
import { t } from "i18next";
import { useAtomValue } from "jotai";
import React, { useCallback, useEffect, useMemo } from "react";
import { Platform, View, type ViewStyle } from "react-native";
import { RailSkeleton } from "@/components/home/RailSkeleton";
import { Freshness } from "@/constants/queryFreshness";
import {
  scrollListToStart,
  useHomeRowPosition,
} from "@/hooks/useHomeRowPosition";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { Button } from "../Button";
import { Text } from "./Text";

const ITEM_STYLE = { marginRight: 10 };
const RAIL_DRAW_DISTANCE = Platform.OS === "android" ? 120 : 250;
const RAIL_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;

const defaultKeyExtractor = (item: BaseItemDto, index: number) =>
  item.Id ?? String(index);

interface HorizontalScrollProps
  extends Omit<FlashListProps<BaseItemDto>, "renderItem" | "data" | "style"> {
  queryFn: ({
    pageParam,
    signal,
  }: {
    pageParam: number;
    signal?: AbortSignal;
  }) => Promise<BaseItemDtoQueryResult | null>;
  queryKey: string[];
  initialData?: BaseItemDto[];
  placeholderData?:
    | InfiniteData<BaseItemDtoQueryResult | null, number>
    | (() => InfiniteData<BaseItemDtoQueryResult | null, number> | undefined);
  staleTime?: number;
  enabled?: boolean;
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
  initialData: _initialData = [],
  placeholderData,
  staleTime = Freshness.catalog,
  enabled = true,
  renderItem,
  containerStyle,
  contentContainerStyle,
  loadingContainerStyle,
  loading = false,
  height: _height = 164,
  onSettled,
  keyExtractor = defaultKeyExtractor,
  ...props
}: HorizontalScrollProps): React.ReactElement {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetching,
    isPlaceholderData,
    refetch,
  } = useInfiniteQuery({
    queryKey,
    queryFn,
    staleTime,
    placeholderData,
    getNextPageParam: (lastPage, pages) => {
      if (
        !lastPage?.Items?.length ||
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
        return accumulatedItems;
      }
      return undefined;
    },
    initialPageParam: 0,
    enabled: enabled && !!api && !!user?.Id,
  });

  const flatData = useMemo(() => {
    return (
      (data?.pages.flatMap((p) => p?.Items).filter(Boolean) as BaseItemDto[]) ||
      []
    );
  }, [data]);

  const rowKey = useMemo(() => JSON.stringify(queryKey), [queryKey]);
  const itemKeys = useMemo(
    () => flatData.map((item) => item.Id ?? ""),
    [flatData],
  );

  const rowPosition = useHomeRowPosition<FlashListRef<BaseItemDto>>(
    rowKey,
    itemKeys,
    scrollListToStart,
    data?.pages.length ?? 0,
  );

  const settledRef = React.useRef(false);
  useEffect(() => {
    if (
      !settledRef.current &&
      ((data !== undefined && !isPlaceholderData) || isError)
    ) {
      settledRef.current = true;
      onSettled?.();
    }
  }, [data, isPlaceholderData, isError, onSettled]);

  const renderRowItem = useCallback(
    ({ item, index }: { item: BaseItemDto; index: number }) => (
      <View style={ITEM_STYLE}>{renderItem(item, index)}</View>
    ),
    [renderItem],
  );

  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetching && !isPlaceholderData) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetching, isPlaceholderData, fetchNextPage]);

  const mergedContentContainerStyle = useMemo(
    () => ({
      paddingHorizontal: 16,
      ...contentContainerStyle,
    }),
    [contentContainerStyle],
  );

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
      <View style={loadingContainerStyle}>
        <RailSkeleton orientation='vertical' />
      </View>
    );
  }

  return (
    <View style={containerStyle}>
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
        keyExtractor={keyExtractor}
        renderItem={renderRowItem}
        horizontal
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        drawDistance={RAIL_DRAW_DISTANCE}
        overrideProps={RAIL_OVERRIDE_PROPS}
        contentContainerStyle={mergedContentContainerStyle}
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
    </View>
  );
}
