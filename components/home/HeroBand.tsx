import { Feather } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useStore } from "jotai";
import { memo, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FlatList,
  Platform,
  Pressable,
  useWindowDimensions,
  View,
} from "react-native";
import { Badge } from "@/components/Badge";
import { Button } from "@/components/Button";
import { NeonProgress } from "@/components/common/NeonProgress";
import { Image, prefetchServerImage } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import { getItemNavigation } from "@/components/common/TouchableItemRouter";
import { NeonBoard, typeAccent, typeLabel } from "@/constants/Colors";
import { glowRule, Sizes } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { useHaptic } from "@/hooks/useHaptic";
import {
  scrollListToStart,
  useHomeRowPosition,
} from "@/hooks/useHomeRowPosition";
import { usePlayMedia } from "@/hooks/usePlayMedia";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { formatEpisodeNumber } from "@/utils/episodes";
import { BACKDROP_QUALITY } from "@/utils/imageSizes";
import { getBackdropUrl } from "@/utils/jellyfin/image/getBackdropUrl";
import { seasonHeaderTitle } from "@/utils/jellyfin/showCards";
import { qualityLabel } from "@/utils/mediaQuality";
import { markNavTap } from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import { holdTappedCard } from "@/utils/tappedCard";
import { runtimeTicksToMinutes } from "@/utils/time";
import {
  TITLE_BACKDROP_WIDTH,
  titlePageArtworkUris,
} from "@/utils/titlePageArtwork";

export const HERO_HEIGHT = 176;
const DEFAULT_TRANSITION = Platform.isTV ? undefined : 0;

interface Props {
  items: BaseItemDto[];
  /** Eyebrow prefix before the type: "CONTINUE WATCHING" or "FEATURED". */
  eyebrow: string;
}

const heroKeyExtractor = (item: BaseItemDto) => item.Id ?? "";

/**
 * The Home hero band: a 176 backdrop with a 3pt type tally on the left edge,
 * the quality badge top-right, eyebrow, Condensed 30 title, a meta line and
 * a 3pt progress beside a compact RESUME / PLAY in the type colour. Paging
 * is a swipe; the tally is the only chrome.
 */
export const HeroBand = memo<Props>(function HeroBand({ items, eyebrow }) {
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const resetPosition = useCallback((view: FlatList<BaseItemDto>) => {
    scrollListToStart(view);
    setIndex(0);
  }, []);
  const itemKeys = useMemo(() => items.map((item) => item.Id ?? ""), [items]);
  const rowPosition = useHomeRowPosition(
    "featured-hero",
    itemKeys,
    resetPosition,
  );
  const renderSlide = useCallback(
    ({ item }: { item: BaseItemDto }) => (
      <HeroSlide item={item} width={width} eyebrow={eyebrow} />
    ),
    [width, eyebrow],
  );
  const getItemLayout = useCallback(
    (_: unknown, i: number) => ({
      length: width,
      offset: width * i,
      index: i,
    }),
    [width],
  );
  if (items.length === 0) return null;
  return (
    <View style={{ height: HERO_HEIGHT }}>
      <FlatList
        ref={rowPosition.ref}
        onLayout={rowPosition.onReady}
        onContentSizeChange={rowPosition.flush}
        data={items}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        keyExtractor={heroKeyExtractor}
        onMomentumScrollEnd={(e) =>
          setIndex(Math.round(e.nativeEvent.contentOffset.x / width))
        }
        renderItem={renderSlide}
        getItemLayout={getItemLayout}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        windowSize={3}
        removeClippedSubviews={Platform.OS === "android"}
      />
      {items.length > 1 ? (
        <Text
          variant='tally'
          allowFontScaling={false}
          style={{
            position: "absolute",
            right: Sizes.gutter,
            bottom: 8,
            color: NeonBoard.low,
          }}
        >
          {index + 1}/{items.length}
        </Text>
      ) : null}
    </View>
  );
});

const HeroSlide = memo<{
  item: BaseItemDto;
  width: number;
  eyebrow: string;
}>(function HeroSlide({ item, width, eyebrow }) {
  const api = useAtomValue(apiAtom);
  const store = useStore();
  const queryClient = useQueryClient();
  const isOffline = useOfflineMode();
  const router = useRouter();
  const { t } = useTranslation();
  const haptic = useHaptic("light");
  const playMedia = usePlayMedia();
  const from = useItemNavigationOrigin() ?? "(home)";
  const accent = typeAccent(item);

  // Canonical backdrop URL shared with Movie/Series detail pages (0ms RAM hit).
  const uri = useMemo(
    () =>
      getBackdropUrl({
        api,
        item,
        quality: BACKDROP_QUALITY,
        width: TITLE_BACKDROP_WIDTH,
      }),
    [api, item],
  );
  const source = useMemo(() => (uri ? { uri } : undefined), [uri]);
  const slideSizeStyle = useMemo(
    () => ({ width, height: HERO_HEIGHT }),
    [width],
  );

  const open = useCallback(() => {
    haptic();
    const navigation = getItemNavigation(item, from);
    markNavTap(navigation);
    const card = isOffline || Platform.isTV ? undefined : holdTappedCard(item);
    const activeApi = store.get(apiAtom);
    const activeUser = store.get(userAtom);
    prefetchItemRoute(queryClient, activeApi, activeUser, item, {
      isOffline,
      isTV: Platform.isTV,
    });
    router.push(
      (card && "params" in navigation
        ? { ...navigation, params: { ...navigation.params, card } }
        : navigation) as any,
    );
    if (isOffline || Platform.isTV || !activeApi) return;
    for (const artUri of titlePageArtworkUris(activeApi, item)) {
      void prefetchServerImage(artUri, activeApi.basePath).catch(
        () => undefined,
      );
    }
  }, [item, from, router, haptic, isOffline, queryClient, store]);

  const position = item.UserData?.PlaybackPositionTicks ?? 0;
  const runtime = item.RunTimeTicks ?? 0;
  const progress = runtime > 0 ? position / runtime : 0;
  const left = runtime > 0 ? runtimeTicksToMinutes(runtime - position) : null;
  const meta = [
    item.ProductionYear,
    runtime > 0 ? runtimeTicksToMinutes(runtime) : null,
  ]
    .filter(Boolean)
    .join("   ");
  // A season reads "Mia and Me · Season 4", never "Season 4" on its own
  const title =
    item.Type === "Episode"
      ? (item.SeriesName ?? item.Name)
      : item.Type === "Season"
        ? seasonHeaderTitle(item.SeriesName, item.Name)
        : item.Name;
  const subtitle =
    item.Type === "Episode"
      ? `${formatEpisodeNumber(item, { includeSeason: true })} · ${item.Name}`
      : null;
  const quality = qualityLabel(item);

  const play = useCallback(() => {
    haptic();
    void playMedia(
      { itemId: item.Id!, offline: false, playbackPositionTicks: position },
      { item },
    );
  }, [haptic, playMedia, item, position]);

  return (
    <Pressable onPress={open} style={slideSizeStyle}>
      {source ? (
        <Image
          source={source}
          style={slideSizeStyle}
          contentFit='cover'
          cachePolicy='memory-disk'
          priority='high'
          transition={DEFAULT_TRANSITION}
        />
      ) : (
        <View style={[slideSizeStyle, { backgroundColor: NeonBoard.card }]} />
      )}
      {/* Flat wash so the type reads; no gradient. */}
      <View
        style={{
          position: "absolute",
          inset: 0,
          backgroundColor: "rgba(5,6,8,0.62)",
        }}
      />
      <View
        style={[
          {
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: Sizes.tally,
            backgroundColor: accent,
          },
          glowRule(accent),
        ]}
      />
      {quality ? (
        <Badge
          text={quality}
          tint={NeonBoard.mid}
          style={{ position: "absolute", top: 10, right: Sizes.gutter }}
        />
      ) : null}
      <View
        style={{
          position: "absolute",
          left: Sizes.rowLead,
          right: Sizes.gutter,
          top: 40,
          bottom: 12,
          justifyContent: "space-between",
        }}
      >
        <View>
          <Text variant='eyebrow' accent={accent} numberOfLines={1}>
            {eyebrow} · {typeLabel(item) ?? ""}
          </Text>
          <Text variant='display' numberOfLines={1} style={{ marginTop: 4 }}>
            {title}
          </Text>
          <Text variant='meta' numberOfLines={1} style={{ marginTop: 4 }}>
            {subtitle ? `${subtitle}   ` : ""}
            <Text variant='meta'>{meta}</Text>
            {left && position > 0 ? (
              <Text variant='meta' muted>
                {"   "}
                {left} left
              </Text>
            ) : null}
          </Text>
        </View>
        <View className='flex flex-row items-center' style={{ gap: 12 }}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            {position > 0 ? (
              <NeonProgress progress={progress} color={accent} />
            ) : null}
          </View>
          <Button
            compact
            accent={accent}
            onPress={play}
            style={{ flexGrow: 0, flexShrink: 0 }}
            iconLeft={
              <Feather name='play' size={16} color={NeonBoard.onAccent} />
            }
          >
            {position > 0 ? t("item.resume") : t("item.play")}
          </Button>
        </View>
      </View>
    </Pressable>
  );
});
