import { FlashList, type FlashListProps } from "@shopify/flash-list";
import React, {
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
} from "react";
import { Platform, View, type ViewStyle } from "react-native";
import { NeonBoard } from "@/constants/Colors";
import { Text } from "./Text";

export interface HorizontalScrollRef {
  scrollToIndex: (index: number, viewOffset: number) => void;
}

interface HorizontalScrollProps<T>
  extends Omit<FlashListProps<T>, "renderItem" | "estimatedItemSize" | "data"> {
  data?: T[] | null;
  renderItem: (item: T, index: number) => React.ReactNode;
  keyExtractor?: (item: T, index: number) => string;
  containerStyle?: ViewStyle;
  contentContainerStyle?: ViewStyle;
  height?: number;
  loading?: boolean;
  extraData?: any;
  noItemsText?: string;
}

const ITEM_WRAPPER_STYLE = { marginRight: 10 } as const;
const DEFAULT_CONTENT_CONTAINER_STYLE = { paddingHorizontal: 16 } as const;
const RAIL_DRAW_DISTANCE = Platform.OS === "android" ? 120 : 250;
const RAIL_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;

export const HorizontalScroll = <T,>(
  props: HorizontalScrollProps<T> & {
    ref?: React.ForwardedRef<HorizontalScrollRef>;
  },
) => {
  const {
    data = [],
    keyExtractor,
    renderItem,
    containerStyle,
    contentContainerStyle,
    loading = false,
    height = 164,
    extraData,
    noItemsText,
    ref,
    ...restProps
  } = props;

  const flashListRef = useRef<React.ComponentRef<typeof FlashList<T>>>(null);

  useImperativeHandle(
    ref!,
    () => ({
      scrollToIndex: (index: number, viewOffset: number) => {
        flashListRef.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0,
          viewOffset,
        });
      },
    }),
    [],
  );

  const renderFlashListItem = useCallback(
    ({ item, index }: { item: T; index: number }) => (
      <View style={ITEM_WRAPPER_STYLE}>{renderItem(item, index)}</View>
    ),
    [renderItem],
  );

  const mergedContentContainerStyle = useMemo(
    () =>
      contentContainerStyle
        ? { ...DEFAULT_CONTENT_CONTAINER_STYLE, ...contentContainerStyle }
        : DEFAULT_CONTENT_CONTAINER_STYLE,
    [contentContainerStyle],
  );

  const containerBoxStyle = useMemo(
    () => (containerStyle ? [{ height }, containerStyle] : { height }),
    [height, containerStyle],
  );

  const emptyComponent = useMemo(
    () => (
      <View className='flex-1 justify-center items-center'>
        <Text variant='meta' muted className='text-center'>
          {noItemsText || "No data available"}
        </Text>
      </View>
    ),
    [noItemsText],
  );

  if (!data || loading) {
    return (
      <View style={{ paddingHorizontal: 16 }}>
        <View
          style={{
            height: 96,
            marginBottom: 8,
            backgroundColor: NeonBoard.card2,
          }}
        />
        <View
          style={{
            height: 40,
            marginBottom: 4,
            backgroundColor: NeonBoard.card2,
          }}
        />
      </View>
    );
  }

  return (
    <View style={containerBoxStyle}>
      <FlashList<T>
        ref={flashListRef}
        data={data}
        extraData={extraData}
        renderItem={renderFlashListItem}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={mergedContentContainerStyle}
        keyExtractor={keyExtractor}
        drawDistance={RAIL_DRAW_DISTANCE}
        overrideProps={RAIL_OVERRIDE_PROPS}
        ListEmptyComponent={emptyComponent}
        {...restProps}
      />
    </View>
  );
};
