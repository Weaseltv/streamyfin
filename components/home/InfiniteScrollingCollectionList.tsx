import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  type QueryFunction,
  type QueryKey,
  useInfiniteQuery,
} from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { Button } from "@/components/Button";
import { SectionHeader } from "@/components/common/SectionHeader";
import { Text } from "@/components/common/Text";
import { ItemCard, RAIL_GAP, railCardWidth } from "@/components/home/ItemCard";
import { RailSkeleton } from "@/components/home/RailSkeleton";
import { RecentlyAddedCardText } from "@/components/home/RecentlyAddedCardText";
import { Loader } from "@/components/Loader";
import { Sizes } from "@/constants/neon";
import {
  scrollListToStart,
  useHomeRowPosition,
} from "@/hooks/useHomeRowPosition";
import { useSetting } from "@/utils/atoms/settings";
import { rowBadges } from "@/utils/streamingCollections";
import { TouchableItemRouter } from "../common/TouchableItemRouter";
import { ItemCardText } from "../ItemCardText";

interface Props extends ViewProps {
  title?: string | null;
  /** Small line over the title, as on the TV ("NEXT UP &"). */
  kicker?: string;
  orientation?: "horizontal" | "vertical";
  /** Rule colour: volt on Home; the type colour elsewhere. */
  accent?: string;
  /** Badge override for every card (the next-up rail). */
  badge?: string | null;
  badgeColor?: string;
  disabled?: boolean;
  queryKey: QueryKey;
  queryFn: QueryFunction<BaseItemDto[], QueryKey, number>;
  hideIfEmpty?: boolean;
  /**
   * Drop items from the rendered rail without touching the query. Used by the
   * Continue & Next Up / Next Up rails to hide series the user dismissed —
   * filtering here rather than in queryFn keeps it instant (no refetch, no
   * skeleton) and leaves pagination, which keys off raw page length, alone.
   */
  excludeItem?: (item: BaseItemDto) => boolean;
  pageSize?: number;
  /** False disables next-page fetches (defaults to `!recentlyAdded`). */
  paginated?: boolean;
  staleTime?: number;
  onPressSeeAll?: () => void;
  enabled?: boolean;
  retry?: number;
  /**
   * Fires once per mount when the query *settles* — success or error. Home's
   * priority gate consumes this, so a failed rail must still report in;
   * reporting only on success left every lower-priority section disabled
   * forever behind one broken endpoint.
   */
  onSettled?: () => void;
  /**
   * A Recently Added row: Season and Series cards carry the show's name and
   * how many episodes just arrived ("Season 4 · 26 New", "32 New"), which replaces
   * the unwatched count in a show poster's corner.
   */
  recentlyAdded?: boolean;
}

const CONTENT_CONTAINER_STYLE = { paddingHorizontal: Sizes.gutter } as const;
const HOME_MVCP = { disabled: true } as const;
const RAIL_DRAW_DISTANCE = Platform.OS === "android" ? 120 : 250;
const RAIL_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;

export const InfiniteScrollingCollectionList = memo<Props>(
  function InfiniteScrollingCollectionList({
    title,
    kicker,
    orientation = "vertical",
    accent,
    badge,
    badgeColor,
    disabled = false,
    queryFn,
    queryKey,
    hideIfEmpty = false,
    excludeItem,
    pageSize = 10,
    paginated,
    staleTime = 60 * 1000,
    onPressSeeAll,
    enabled = true,
    retry,
    onSettled,
    recentlyAdded = false,
    ...props
  }) {
    const effectivePageSize = Math.max(1, pageSize);
    const shouldPaginate = paginated ?? !recentlyAdded;
    const hasCalledOnSettled = useRef(false);
    const {
      data,
      isLoading,
      isFetchingNextPage,
      hasNextPage,
      fetchNextPage,
      isSuccess,
      isError,
      isFetching,
      refetch,
    } = useInfiniteQuery({
      queryKey: queryKey,
      queryFn: ({ pageParam = 0, ...context }) =>
        queryFn({ ...context, queryKey, pageParam }),
      getNextPageParam: (lastPage, allPages) => {
        if (!shouldPaginate || lastPage.length < effectivePageSize) {
          return undefined;
        }
        // Otherwise, return the next start index based on how many items we already loaded.
        // This avoids overlaps if the server/page size differs from our configured page size.
        return allPages.reduce((acc, page) => acc + page.length, 0);
      },
      initialPageParam: 0,
      staleTime,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      enabled,
      retry,
    });

    // Notify the parent once this rail settles either way.
    useEffect(() => {
      if ((isSuccess || isError) && !hasCalledOnSettled.current && onSettled) {
        hasCalledOnSettled.current = true;
        onSettled();
      }
    }, [isSuccess, isError, onSettled]);

    const { t } = useTranslation();
    const useEpisodeImagesForNextUp = useSetting("useEpisodeImagesForNextUp");

    // Flatten all pages into a single array (and de-dupe by Id to avoid UI duplicates)
    const allItems = useMemo(() => {
      const items = data?.pages.flat() ?? [];
      const seen = new Set<string>();
      const deduped: BaseItemDto[] = [];

      for (const item of items) {
        const id = item.Id;
        if (!id) continue;
        if (seen.has(id)) continue;
        seen.add(id);
        if (excludeItem?.(item)) continue;
        deduped.push(item);
      }

      return deduped;
    }, [data, excludeItem]);

    const rowKey = useMemo(() => JSON.stringify(queryKey), [queryKey]);
    const itemKeys = useMemo(
      () => allItems.map((item) => item.Id ?? ""),
      [allItems],
    );
    const rowPosition = useHomeRowPosition<FlashListRef<BaseItemDto>>(
      rowKey,
      itemKeys,
      scrollListToStart,
      data?.pages.length ?? 0,
    );

    // Type badges only on rows that mix movies and shows, unless the caller decides
    const badgeFor = useMemo(
      () =>
        badge === undefined
          ? rowBadges(allItems)
          : (_item: BaseItemDto) => badge,
      [badge, allItems],
    );
    const cardStyle = useMemo(
      () => ({ width: railCardWidth(orientation) }),
      [orientation],
    );
    const cardExtras = useMemo(
      () => ({
        useEpisodePoster: useEpisodeImagesForNextUp,
        badgeFor,
        badgeColor,
        orientation,
        cardStyle,
        Caption: recentlyAdded ? RecentlyAddedCardText : ItemCardText,
        // "N New" under the title replaces a show's unwatched count
        unplayedCount: !recentlyAdded,
      }),
      [
        useEpisodeImagesForNextUp,
        badgeFor,
        badgeColor,
        orientation,
        cardStyle,
        recentlyAdded,
      ],
    );
    const renderRailItem = useCallback(
      ({ item }: { item: BaseItemDto }) => (
        <TouchableItemRouter item={item} style={cardExtras.cardStyle}>
          <ItemCard
            item={item}
            orientation={cardExtras.orientation}
            useEpisodePoster={cardExtras.useEpisodePoster}
            badge={cardExtras.badgeFor(item)}
            badgeColor={cardExtras.badgeColor}
            unplayedCount={cardExtras.unplayedCount}
          />
          <cardExtras.Caption item={item} />
        </TouchableItemRouter>
      ),
      [cardExtras],
    );

    const snapOffsets = useMemo(() => {
      const itemWidth = railCardWidth(orientation) + RAIL_GAP;
      return allItems.map((_, index) => index * itemWidth);
    }, [allItems, orientation]);

    const loadMore = useCallback(() => {
      if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
    }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

    // `isError` deliberately overrides hideIfEmpty: a rail that failed is not an
    // empty rail, and silently removing it is what made a partial outage look
    // like an empty Home screen.
    if (hideIfEmpty === true && allItems.length === 0 && !isLoading && !isError)
      return null;
    if (disabled || !title) return null;

    return (
      <View {...props}>
        <SectionHeader
          title={title}
          kicker={kicker}
          accent={accent}
          actionLabel={
            onPressSeeAll
              ? t("common.seeAll", { defaultValue: "See all" })
              : undefined
          }
          actionDisabled={isLoading}
          onPressAction={onPressSeeAll}
          count={
            isLoading || onPressSeeAll || allItems.length === 0
              ? undefined
              : allItems.length
          }
        />
        {isError && allItems.length === 0 && (
          <View style={{ paddingHorizontal: Sizes.gutter, gap: 8 }}>
            <Text variant='meta' muted>
              {t("home.section_failed")}
            </Text>
            <Button
              accent={accent}
              variant='border'
              loading={isFetching}
              onPress={() => refetch()}
            >
              {t("home.retry")}
            </Button>
          </View>
        )}
        {isLoading === false && !isError && allItems.length === 0 && (
          <View style={{ paddingHorizontal: Sizes.gutter }}>
            <Text variant='meta' muted>
              {t("home.no_items")}
            </Text>
          </View>
        )}
        {isLoading ? (
          <RailSkeleton orientation={orientation} />
        ) : allItems.length > 0 ? (
          // Virtualized: a plain horizontal ScrollView kept every card of every
          // loaded page mounted (with its image and subscriptions), so a rail
          // paged ten deep held ~100 live cards per rail across Home. FlashList
          // recycles cells and only mounts what is near the viewport.
          <FlashList
            ref={rowPosition.ref}
            onLoad={rowPosition.onReady}
            onContentSizeChange={rowPosition.flush}
            maintainVisibleContentPosition={
              rowPosition.home ? HOME_MVCP : undefined
            }
            horizontal
            data={allItems}
            keyExtractor={railKeyExtractor}
            renderItem={renderRailItem}
            extraData={cardExtras}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={CONTENT_CONTAINER_STYLE}
            ItemSeparatorComponent={RailGap}
            drawDistance={RAIL_DRAW_DISTANCE}
            overrideProps={RAIL_OVERRIDE_PROPS}
            onEndReached={shouldPaginate ? loadMore : undefined}
            onEndReachedThreshold={0.5}
            snapToOffsets={snapOffsets}
            decelerationRate='fast'
            ListFooterComponent={
              isFetchingNextPage ? (
                // Zero height, the spinner floating in it: FlashList fixes a
                // horizontal row's height for good from what its content
                // measures when the row is first laid out. A row laid out while
                // this spinner showed (70pt margin + 20pt spinner) stayed 90pt
                // tall and cut every poster in half until the app was restarted
                // (owner, 2026-12-11).
                <View style={{ width: RAIL_GAP + 20, height: 0 }}>
                  <View
                    style={{
                      position: "absolute",
                      left: RAIL_GAP,
                      top: orientation === "horizontal" ? 37 : 70,
                    }}
                  >
                    <Loader />
                  </View>
                </View>
              ) : null
            }
          />
        ) : null}
      </View>
    );
  },
);

const railKeyExtractor = (item: BaseItemDto) => item.Id ?? "";
const RailGap = () => <View style={{ width: RAIL_GAP }} />;
