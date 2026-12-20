import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  type QueryFunction,
  type QueryKey,
  useQuery,
} from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { Button } from "@/components/Button";
import { SectionHeader } from "@/components/common/SectionHeader";
import { Text } from "@/components/common/Text";
import { ItemCard, RAIL_GAP, railCardWidth } from "@/components/home/ItemCard";
import { RailSkeleton } from "@/components/home/RailSkeleton";
import { Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import {
  scrollListToStart,
  useHomeRowPosition,
} from "@/hooks/useHomeRowPosition";
import { useInView } from "@/hooks/useInView";
import { useSetting } from "@/utils/atoms/settings";
import {
  collectionCardPresentation,
  rowBadges,
} from "@/utils/streamingCollections";
import { TouchableItemRouter } from "../common/TouchableItemRouter";
import { ItemCardText } from "../ItemCardText";

interface Props extends ViewProps {
  title?: string | null;
  /** Small line over the title, as on the TV ("NEXT UP &"). */
  kicker?: string;
  /** Query tag for matching loading placeholders; real cards use their own Tags. */
  collectionTag?: string;
  orientation?: "horizontal" | "vertical";
  /** Rule colour: volt on Home; the type colour on item, search and watchlist pages. */
  accent?: string;
  /** Badge override for every card (the next-up rail). */
  badge?: string | null;
  badgeColor?: string;
  disabled?: boolean;
  queryKey: QueryKey;
  queryFn: QueryFunction<BaseItemDto[]>;
  refetchInterval?: number | false;
  /** Live curated rows must not retain or persist yesterday's collections. */
  cache?: boolean;
  staleTime?: number;
  enabled?: boolean;
  hideIfEmpty?: boolean;
  scrollY?: number; // For lazy loading
  enableLazyLoading?: boolean; // Enable/disable lazy loading
  onSettled?: () => void;
}

const CONTENT_STYLE_DEFAULT = { paddingHorizontal: Sizes.gutter } as const;
const CONTENT_STYLE_ARTWORK = {
  paddingHorizontal: Sizes.gutter,
  paddingVertical: 8,
} as const;
const HOME_MVCP = { disabled: true } as const;
const RAIL_DRAW_DISTANCE = Platform.OS === "android" ? 120 : 250;
const RAIL_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;
const EMPTY_ITEMS: BaseItemDto[] = [];

const railKeyExtractor = (item: BaseItemDto) => item.Id ?? "";
const RailGap = () => <View style={{ width: RAIL_GAP }} />;

export const ScrollingCollectionList = memo<Props>(
  function ScrollingCollectionList({
    title,
    kicker,
    collectionTag,
    orientation = "vertical",
    accent,
    badge,
    badgeColor,
    disabled = false,
    queryFn,
    queryKey,
    refetchInterval,
    cache = true,
    staleTime,
    enabled = true,
    hideIfEmpty = false,
    scrollY = 0,
    enableLazyLoading = false,
    onSettled,
    ...props
  }) {
    const layout = useMemo(
      () => ({
        width: railCardWidth(orientation),
      }),
      [orientation],
    );
    const presentation = useCallback(
      (item: Pick<BaseItemDto, "Type" | "Tags">) =>
        collectionCardPresentation(
          Platform.isTV || orientation !== "vertical" ? {} : item,
          layout,
        ),
      [orientation, layout],
    );
    const placeholder = useMemo(
      () =>
        presentation(
          collectionTag ? { Type: "BoxSet", Tags: [collectionTag] } : {},
        ),
      [presentation, collectionTag],
    );
    const { ref, isInView, onLayout } = useInView(scrollY, {
      enabled: enableLazyLoading,
    });

    const queryEnabled = enabled && (enableLazyLoading ? isInView : true);

    const { data, isLoading, isError, isFetching, refetch } = useQuery({
      queryKey: queryKey,
      queryFn,
      staleTime: staleTime ?? (cache ? Freshness.catalog : 0),
      ...(cache ? {} : { gcTime: 0 }),
      refetchOnWindowFocus: !cache,
      refetchOnReconnect: true,
      refetchInterval,
      enabled: queryEnabled,
    });

    const settledRef = useRef(false);
    useEffect(() => {
      if (
        !settledRef.current &&
        !isLoading &&
        (data !== undefined || isError)
      ) {
        settledRef.current = true;
        onSettled?.();
      }
    }, [data, isError, isLoading, onSettled]);

    const { t } = useTranslation();
    const useEpisodeImagesForNextUp = useSetting("useEpisodeImagesForNextUp");

    const items = data ?? EMPTY_ITEMS;
    // Show skeleton if loading OR waiting to become enabled without cached data
    const shouldShowSkeleton =
      isLoading ||
      (!queryEnabled && data === undefined) ||
      (enableLazyLoading && !isInView);
    const hasArtworkCards = useMemo(
      () => items.some((item) => presentation(item).imageOnly),
      [items, presentation],
    );

    const rowKey = useMemo(() => JSON.stringify(queryKey), [queryKey]);
    const itemKeys = useMemo(() => items.map((item) => item.Id ?? ""), [items]);
    const rowPosition = useHomeRowPosition<FlashListRef<BaseItemDto>>(
      rowKey,
      itemKeys,
      scrollListToStart,
    );

    // Hoisted out of per-item render to eliminate O(N^2) badge scans
    const badgeFor = useMemo(
      () =>
        badge === undefined ? rowBadges(items) : (_item: BaseItemDto) => badge,
      [badge, items],
    );

    const cardExtras = useMemo(
      () => ({
        presentation,
        orientation,
        useEpisodePoster: useEpisodeImagesForNextUp,
        badgeFor,
        badgeColor,
      }),
      [
        presentation,
        orientation,
        useEpisodeImagesForNextUp,
        badgeFor,
        badgeColor,
      ],
    );

    const renderRailItem = useCallback(
      ({ item }: { item: BaseItemDto }) => {
        const card = cardExtras.presentation(item);
        return (
          <TouchableItemRouter
            item={item}
            style={{ width: card.width }}
            {...(card.imageOnly
              ? {
                  accessible: true,
                  accessibilityRole: "button" as const,
                  accessibilityLabel: item.Name ?? undefined,
                }
              : {})}
          >
            <ItemCard
              item={item}
              orientation={cardExtras.orientation}
              useEpisodePoster={cardExtras.useEpisodePoster}
              badge={cardExtras.badgeFor(item)}
              badgeColor={cardExtras.badgeColor}
            />
            {!card.imageOnly && <ItemCardText item={item} />}
          </TouchableItemRouter>
        );
      },
      [cardExtras],
    );

    if (
      hideIfEmpty === true &&
      items.length === 0 &&
      !shouldShowSkeleton &&
      !isError
    )
      return null;
    if (disabled || !title) return null;

    return (
      <View ref={ref} onLayout={onLayout} {...props}>
        <SectionHeader
          title={title}
          kicker={kicker}
          accent={accent}
          count={shouldShowSkeleton ? undefined : items.length}
        />
        {isError && items.length === 0 && (
          <View style={{ paddingHorizontal: Sizes.gutter, gap: 8 }}>
            <Text variant='meta' muted>
              {t("home.section_failed")}
            </Text>
            <Button
              variant='border'
              loading={isFetching}
              onPress={() => void refetch()}
            >
              {t("home.retry")}
            </Button>
          </View>
        )}
        {!shouldShowSkeleton && !isError && items.length === 0 && (
          <View style={{ paddingHorizontal: Sizes.gutter }}>
            <Text variant='meta' muted>
              {t("home.no_items")}
            </Text>
          </View>
        )}
        {shouldShowSkeleton ? (
          <RailSkeleton
            orientation={orientation}
            width={placeholder.width}
            imageOnly={placeholder.imageOnly}
          />
        ) : items.length > 0 ? (
          <FlashList
            ref={rowPosition.ref}
            onLoad={rowPosition.onReady}
            onContentSizeChange={rowPosition.flush}
            maintainVisibleContentPosition={
              rowPosition.home ? HOME_MVCP : undefined
            }
            horizontal
            data={items}
            keyExtractor={railKeyExtractor}
            renderItem={renderRailItem}
            extraData={cardExtras}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={
              hasArtworkCards ? CONTENT_STYLE_ARTWORK : CONTENT_STYLE_DEFAULT
            }
            ItemSeparatorComponent={RailGap}
            drawDistance={RAIL_DRAW_DISTANCE}
            overrideProps={RAIL_OVERRIDE_PROPS}
            removeClippedSubviews={hasArtworkCards ? false : undefined}
          />
        ) : null}
      </View>
    );
  },
);
