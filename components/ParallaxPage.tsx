import { LinearGradient } from "expo-linear-gradient";
import { useHeaderHeight } from "expo-router/react-navigation";
import {
  type PropsWithChildren,
  type ReactElement,
  useEffect,
  useRef,
} from "react";
import {
  type NativeScrollEvent,
  Platform,
  View,
  type ViewProps,
} from "react-native";
import Animated, {
  interpolate,
  useAnimatedRef,
  useAnimatedStyle,
  useScrollViewOffset,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  NearScreenAnchor,
  NearScreenProvider,
  useNearScreenScroll,
} from "@/components/common/NearScreen";
import { PHONE_HEADER_BAR_HEIGHT } from "@/components/stacks/PhoneStackHeader";
import { NeonBoard } from "@/constants/Colors";
import { Scrims } from "@/constants/neon";

const IS_ANDROID_PHONE = Platform.OS === "android" && !Platform.isTV;

function useAndroidPhoneHeaderHeight(topInset: number): number {
  return topInset + PHONE_HEADER_BAR_HEIGHT;
}

function useNativeHeaderHeight(_topInset: number): number {
  return useHeaderHeight();
}

/**
 * Header height for the scroll-protection band behind transparent stack headers.
 * On Android phones `PhoneStackHeader` is always `PHONE_HEADER_BAR_HEIGHT + insets.top`;
 * skipping `useHeaderHeight()` avoids subscribing to `HeaderHeightContext` and
 * eliminates a Frame-2 full-screen re-render when `NativeStackView` updates from
 * its initial 56dp estimate to 44dp.
 */
export const useParallaxHeaderHeight = IS_ANDROID_PHONE
  ? useAndroidPhoneHeaderHeight
  : useNativeHeaderHeight;

interface Props extends ViewProps {
  headerImage: ReactElement;
  logo?: ReactElement;
  episodePoster?: ReactElement;
  headerHeight?: number;
  /** How far the content overlaps the backdrop (the slate sits on it). */
  overlap?: number;
  onEndReached?: (() => void) | null | undefined;
  /** When this changes after mount (e.g. in-place episode switch), jump scroll back to y=0. */
  scrollResetKey?: string;
  /** Forwarded to NearScreenProvider (default true). */
  nearScreenReady?: boolean;
}

export const ParallaxScrollView: React.FC<PropsWithChildren<Props>> = ({
  children,
  headerImage,
  episodePoster,
  headerHeight = 400,
  overlap = 50,
  logo,
  onEndReached,
  scrollResetKey,
  nearScreenReady = true,
  ...props
}: Props) => {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scrollOffset = useScrollViewOffset(scrollRef);
  // Sections low on a phone page hold their requests until scrolled near,
  // judged on the UI thread from this same offset
  const nearScreen = useNearScreenScroll(scrollOffset, nearScreenReady);
  const prevResetKey = useRef(scrollResetKey);
  useEffect(() => {
    if (prevResetKey.current !== scrollResetKey) {
      prevResetKey.current = scrollResetKey;
      if (scrollResetKey !== undefined) {
        scrollRef.current?.scrollTo({ y: 0, animated: false });
      }
    }
  }, [scrollResetKey, scrollRef]);
  const insets = useSafeAreaInsets();
  // Expo Router's native-stack measurement already includes the status inset
  // (and Android phones use the fixed PhoneStackHeader bar height directly).
  const navigationHeight = useParallaxHeaderHeight(insets.top);
  const protectedHeight = Math.max(navigationHeight, insets.top);
  const protectionStyle = useAnimatedStyle(() => {
    const boundary = Math.max(1, headerHeight - overlap - protectedHeight);
    return {
      opacity: interpolate(
        scrollOffset.value,
        [Math.max(0, boundary - protectedHeight), boundary],
        [0, 1],
        "clamp",
      ),
    };
  });

  const headerAnimatedStyle = useAnimatedStyle(() => {
    return {
      transform: [
        {
          translateY: interpolate(
            scrollOffset.value,
            [-headerHeight, 0, headerHeight],
            [-headerHeight / 2, 0, headerHeight * 0.75],
          ),
        },
        {
          scale: interpolate(
            scrollOffset.value,
            [-headerHeight, 0, headerHeight],
            [2, 1, 1],
          ),
        },
      ],
    };
  });

  function isCloseToBottom({
    layoutMeasurement,
    contentOffset,
    contentSize,
  }: NativeScrollEvent) {
    return (
      layoutMeasurement.height + contentOffset.y >= contentSize.height - 20
    );
  }

  return (
    // collapsable={false}: never flattened, so the band's zIndex stays inside
    // this page. Flattened, the band landed beside the Android phone header
    // (PhoneStackHeader) and its zIndex 100 drew it over the back button.
    <View className='flex-1' collapsable={false} {...props}>
      <Animated.ScrollView
        style={{
          position: "relative",
        }}
        ref={scrollRef}
        // Only pay for a 16ms JS scroll callback when there is actually an
        // end-of-list handler to call. The parallax header itself runs on the
        // UI thread through useScrollViewOffset and does not need this.
        scrollEventThrottle={onEndReached ? 16 : undefined}
        onScroll={
          onEndReached
            ? (e) => {
                if (isCloseToBottom(e.nativeEvent)) onEndReached();
              }
            : undefined
        }
        onContentSizeChange={
          Platform.isTV ? undefined : nearScreen.onContentSizeChange
        }
      >
        {!Platform.isTV && <NearScreenAnchor anchor={nearScreen.anchor} />}
        <Animated.View
          style={[
            {
              height: headerHeight,
              backgroundColor: NeonBoard.stage,
            },
            headerAnimatedStyle,
          ]}
        >
          {headerImage}
        </Animated.View>
        {logo && (
          <View
            style={{
              top: headerHeight - 200,
              height: 130,
              zIndex: 2,
            }}
            className='absolute left-0 w-full z-40 px-4 flex justify-center items-center'
          >
            {logo}
          </View>
        )}

        <View
          style={{
            top: -overlap,
            marginBottom: -overlap,
            paddingBottom: insets.bottom + 32,
          }}
          className='relative flex-1 bg-transparent'
        >
          <LinearGradient
            // The backdrop scrim: the one gradient allowed on item pages.
            colors={Scrims.backdrop}
            locations={Scrims.backdropLocations}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: -(headerHeight - overlap),
              height: headerHeight,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: overlap,
              height: "100%",
              backgroundColor: NeonBoard.stage,
            }}
          />
          {Platform.isTV ? (
            children
          ) : (
            <NearScreenProvider value={nearScreen.value}>
              {children}
            </NearScreenProvider>
          )}
        </View>
      </Animated.ScrollView>
      {!Platform.isTV && (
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
      )}
    </View>
  );
};
