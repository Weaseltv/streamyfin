import { FlashList, type ListRenderItem } from "@shopify/flash-list";
import { LinearGradient } from "expo-linear-gradient";
import { useHeaderHeight } from "expo-router/react-navigation";
import type React from "react";
import { type PropsWithChildren, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/Button";
import { Text } from "@/components/common/Text";
import { ParallaxScrollView } from "@/components/ParallaxPage";
import { NeonBoard } from "@/constants/Colors";
import { Scrims } from "@/constants/neon";
import { GridSkeleton } from "./GridSkeleton";
import { ReadyBackdrop } from "./ReadyBackdrop";

type Render = React.ComponentType<any> | React.ReactElement | null | undefined;

const HEADER_HEIGHT = 300;
const OVERLAP = 50;
const MAX_BACKDROPS = 10;

const AnimatedFlashList = Animated.createAnimatedComponent(FlashList<any>);

interface Props<T> {
  data: T[];
  images: string[];
  logo?: React.ReactElement;
  HeaderContent?: () => React.ReactElement;
  MainContent?: () => React.ReactElement;
  listHeader: string;
  renderItem: (item: T, index: number) => Render;
  keyExtractor: (item: T) => string;
  onEndReached?: (() => void) | null | undefined;
  isLoading?: boolean;
  isFetching?: boolean;
  backdropIdentity: string;
  isError?: boolean;
  onRetry?: () => void;
}

const ParallaxSlideShow = <T,>({
  data,
  images,
  logo,
  HeaderContent,
  MainContent,
  listHeader,
  renderItem,
  keyExtractor,
  onEndReached,
  isLoading = false,
  isFetching = false,
  backdropIdentity,
  isError = false,
  onRetry,
}: PropsWithChildren<Props<T> & ViewProps>) => {
  const insets = useSafeAreaInsets();
  const navigationHeight = useHeaderHeight();
  const protectedHeight = Math.max(navigationHeight, insets.top);
  const { t } = useTranslation();

  const usableImages = useMemo(
    () => [...new Set(images.filter(Boolean))].slice(0, MAX_BACKDROPS),
    [images],
  );

  const scrollOffset = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollOffset.value = event.contentOffset.y;
  });

  const protectionStyle = useAnimatedStyle(() => {
    const boundary = Math.max(1, HEADER_HEIGHT - OVERLAP - protectedHeight);
    return {
      opacity: interpolate(
        scrollOffset.value,
        [Math.max(0, boundary - protectedHeight), boundary],
        [0, 1],
        "clamp",
      ),
    };
  });

  const headerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: interpolate(
          scrollOffset.value,
          [-HEADER_HEIGHT, 0, HEADER_HEIGHT],
          [-HEADER_HEIGHT / 2, 0, HEADER_HEIGHT * 0.75],
        ),
      },
      {
        scale: interpolate(
          scrollOffset.value,
          [-HEADER_HEIGHT, 0, HEADER_HEIGHT],
          [2, 1, 1],
        ),
      },
    ],
  }));

  const renderGridItem = useCallback<ListRenderItem<T>>(
    ({ item, index }) => {
      const col = index % 3;
      const content = renderItem(item, index);
      return (
        <View
          style={{
            flex: 1,
            paddingLeft: col === 0 ? 16 : 6,
            paddingRight: col === 2 ? 16 : 6,
            paddingBottom: 10,
            alignItems: "center",
          }}
        >
          {typeof content === "function" ? null : content}
        </View>
      );
    },
    [renderItem],
  );

  const listHeaderElement = useMemo(
    () => (
      <View>
        <Animated.View
          style={[
            { height: HEADER_HEIGHT, backgroundColor: NeonBoard.stage },
            headerAnimatedStyle,
          ]}
        >
          <ReadyBackdrop key={backdropIdentity} images={usableImages} />
        </Animated.View>
        {logo && (
          <View
            style={{
              top: HEADER_HEIGHT - 200,
              height: 130,
              zIndex: 2,
            }}
            className='absolute left-0 w-full z-40 px-4 flex justify-center items-center'
          >
            {logo}
          </View>
        )}
        <View
          style={{ marginTop: -OVERLAP }}
          className='relative bg-transparent'
        >
          <LinearGradient
            colors={Scrims.backdrop}
            locations={Scrims.backdropLocations}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: -(HEADER_HEIGHT - OVERLAP),
              height: HEADER_HEIGHT,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: OVERLAP,
              bottom: 0,
              backgroundColor: NeonBoard.stage,
            }}
          />
          <View className='flex flex-col space-y-4 px-4'>
            {HeaderContent ? (
              <View className='flex flex-row justify-between w-full'>
                <View className='flex flex-col w-full'>{HeaderContent()}</View>
              </View>
            ) : null}
            {MainContent?.()}
            {isError && (
              <View style={{ gap: 8, paddingVertical: 16 }}>
                <Text variant='meta' muted>
                  {t("home.section_failed")}
                </Text>
                <Button variant='border' loading={isFetching} onPress={onRetry}>
                  {t("home.retry")}
                </Button>
              </View>
            )}
            {listHeader ? (
              <Text className='text-lg font-bold my-2'>{listHeader}</Text>
            ) : null}
            {isLoading ? (
              <View className='flex flex-row flex-wrap'>
                {Array.from({ length: 9 }, (_, i) => (
                  <GridSkeleton key={i} index={i} />
                ))}
              </View>
            ) : null}
          </View>
        </View>
      </View>
    ),
    [
      backdropIdentity,
      usableImages,
      logo,
      HeaderContent,
      MainContent,
      isError,
      isFetching,
      onRetry,
      listHeader,
      isLoading,
      headerAnimatedStyle,
      t,
    ],
  );

  const listEmptyElement = useMemo(
    () =>
      !isLoading && !isError ? (
        <View className='flex flex-col items-center justify-center py-8'>
          <Text className='font-bold text-xl text-neutral-500'>
            {t("home.no_items")}
          </Text>
        </View>
      ) : null,
    [isLoading, isError, t],
  );

  if (Platform.isTV) {
    return (
      <View
        className='flex-1 relative'
        style={{
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <ParallaxScrollView
          className='flex-1 opacity-100'
          headerHeight={HEADER_HEIGHT}
          onEndReached={onEndReached}
          headerImage={
            <ReadyBackdrop key={backdropIdentity} images={usableImages} />
          }
          logo={logo}
        >
          <View className='flex flex-col space-y-4 px-4'>
            <View className='flex flex-row justify-between w-full'>
              <View className='flex flex-col w-full'>{HeaderContent?.()}</View>
            </View>
            {MainContent?.()}
            <View>
              {isError && (
                <View style={{ gap: 8, paddingVertical: 16 }}>
                  <Text variant='meta' muted>
                    {t("home.section_failed")}
                  </Text>
                  <Button
                    variant='border'
                    loading={isFetching}
                    onPress={onRetry}
                  >
                    {t("home.retry")}
                  </Button>
                </View>
              )}
              {isLoading ? (
                <View>
                  <Text className='text-lg font-bold my-2'>{listHeader}</Text>
                  <View className='px-4'>
                    <View className='flex flex-row flex-wrap'>
                      {Array.from({ length: 9 }, (_, i) => (
                        <GridSkeleton key={i} index={i} />
                      ))}
                    </View>
                  </View>
                </View>
              ) : (
                <FlashList
                  data={data}
                  ListEmptyComponent={listEmptyElement}
                  contentInsetAdjustmentBehavior='automatic'
                  ListHeaderComponent={
                    <Text className='text-lg font-bold my-2'>{listHeader}</Text>
                  }
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                  // @ts-expect-error legacy TV renderItem shape
                  renderItem={({ item, index }) => renderItem(item, index)}
                  keyExtractor={keyExtractor}
                  numColumns={3}
                  ItemSeparatorComponent={() => <View className='h-2 w-2' />}
                />
              )}
            </View>
          </View>
        </ParallaxScrollView>
      </View>
    );
  }

  return (
    <View
      className='flex-1 relative'
      collapsable={false}
      style={{
        backgroundColor: NeonBoard.stage,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <AnimatedFlashList
        data={isLoading ? [] : data}
        numColumns={3}
        drawDistance={250}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={listHeaderElement}
        ListEmptyComponent={listEmptyElement}
        renderItem={renderGridItem}
        keyExtractor={keyExtractor as (item: any) => string}
        onEndReached={onEndReached ?? undefined}
        onEndReachedThreshold={0.5}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingBottom: insets.bottom + 32,
          backgroundColor: NeonBoard.stage,
        }}
      />
      <Animated.View
        pointerEvents='none'
        style={[
          {
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: protectedHeight,
            backgroundColor: NeonBoard.stage,
            zIndex: 100,
          },
          protectionStyle,
        ]}
      />
    </View>
  );
};

export default ParallaxSlideShow;
