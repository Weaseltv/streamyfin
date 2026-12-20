import type {
  BaseItemDto,
  ItemSortBy,
  SortOrder,
} from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList } from "@shopify/flash-list";
import {
  type InfiniteData,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useAtomValue } from "jotai";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Platform,
  RefreshControl,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/Button";
import {
  type BrowseType,
  TypeButtonRow,
} from "@/components/common/BrowseButtonRows";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadingLine } from "@/components/common/LoadingLine";
import { PageHead } from "@/components/common/PageHead";
import { prefetchServerImage } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import {
  getItemNavigation,
  TouchableItemRouter,
} from "@/components/common/TouchableItemRouter";
import { FilterButton } from "@/components/filters/FilterButton";
import { ItemCardText } from "@/components/ItemCardText";
import { ItemPoster } from "@/components/posters/ItemPoster";
import { NeonBoard, sectionAccent } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { useManualRefresh } from "@/hooks/useManualRefresh";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import {
  SortByOption,
  SortOrderOption,
  sortOptions,
  sortOrderOptions,
} from "@/utils/atoms/filters";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { markNavTap, useFocusNavTimingStage } from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import {
  favoriteScope,
  WATCHLIST_TYPES,
  type WatchlistGridPage,
  watchlistGridQueryOptions,
} from "@/utils/query/favorites";
import { trimToFirstPage } from "@/utils/query/firstPageOnly";
import { loadRandomItem } from "@/utils/randomItem";
import { holdTappedCard } from "@/utils/tappedCard";
import { titlePageArtworkUris } from "@/utils/titlePageArtwork";

const ACCENT = sectionAccent("watchlist");
const GRID_GAP = 10;
const GRID_DRAW_DISTANCE = Platform.OS === "android" ? 140 : 250;
const GRID_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 5 } : undefined;
const EMPTY_ITEMS: BaseItemDto[] = [];

const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage };
const CELL_START_STYLE = {
  width: "100%" as const,
  marginBottom: 6,
  alignItems: "flex-start" as const,
};
const CELL_CENTER_STYLE = {
  width: "100%" as const,
  marginBottom: 6,
  alignItems: "center" as const,
};
const CELL_END_STYLE = {
  width: "100%" as const,
  marginBottom: 6,
  alignItems: "flex-end" as const,
};
const FILTER_ROW_STYLE = {
  flexDirection: "row" as const,
  paddingHorizontal: Sizes.gutter,
  paddingVertical: 12,
  gap: 8,
};
const ERROR_CONTAINER_STYLE = {
  paddingHorizontal: Sizes.gutter,
  gap: 8,
};

const SORT_OPTION_KEYS = sortOptions.map((s) => s.key);
const SORT_ORDER_KEYS = sortOrderOptions.map((s) => s.key);

const renderSortByLabel = (item: SortByOption) =>
  sortOptions.find((i) => i.key === item)?.value || "";

const renderSortOrderLabel = (item: SortOrderOption) =>
  sortOrderOptions.find((i) => i.key === item)?.value || "";

const keyExtractor = (item: BaseItemDto) => item.Id ?? "";

const CLIENT_SORTABLE = new Set<SortByOption>([
  SortByOption.Default,
  SortByOption.SortName,
  SortByOption.DateCreated,
  SortByOption.ProductionYear,
  SortByOption.PremiereDate,
  SortByOption.CommunityRating,
  SortByOption.CriticRating,
  SortByOption.Runtime,
  SortByOption.OfficialRating,
]);

function sortKeyName(item: BaseItemDto): string {
  return (item.SortName ?? item.Name ?? "").toLowerCase();
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseDateMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function filterAndSortLocal(
  allItems: BaseItemDto[],
  type: BrowseType,
  sortBy: SortByOption,
  sortOrder: SortOrderOption,
): BaseItemDto[] {
  const allowedTypes = WATCHLIST_TYPES[type];
  const filtered =
    type === "All"
      ? [...allItems]
      : allItems.filter(
          (item) => item.Type != null && allowedTypes.includes(item.Type),
        );

  const dir = sortOrder === SortOrderOption.Descending ? -1 : 1;
  if (!CLIENT_SORTABLE.has(sortBy)) {
    return filtered;
  }

  filtered.sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case SortByOption.DateCreated:
        cmp = parseDateMs(a.DateCreated) - parseDateMs(b.DateCreated);
        break;
      case SortByOption.PremiereDate:
        cmp = parseDateMs(a.PremiereDate) - parseDateMs(b.PremiereDate);
        break;
      case SortByOption.ProductionYear:
        cmp = (a.ProductionYear ?? 0) - (b.ProductionYear ?? 0);
        break;
      case SortByOption.CommunityRating:
        cmp = (a.CommunityRating ?? 0) - (b.CommunityRating ?? 0);
        break;
      case SortByOption.CriticRating:
        cmp = (a.CriticRating ?? 0) - (b.CriticRating ?? 0);
        break;
      case SortByOption.Runtime:
        cmp = (a.RunTimeTicks ?? 0) - (b.RunTimeTicks ?? 0);
        break;
      case SortByOption.OfficialRating:
        cmp = compareStrings(
          (a.OfficialRating ?? "").toLowerCase(),
          (b.OfficialRating ?? "").toLowerCase(),
        );
        break;
      default:
        cmp = compareStrings(sortKeyName(a), sortKeyName(b));
        break;
    }
    if (cmp !== 0) return cmp * dir;
    return compareStrings(sortKeyName(a), sortKeyName(b));
  });

  return filtered;
}

/**
 * The Watchlist tab as one grid, as on WeaselPlex TV (owner decision 4):
 * ALL / MOVIES / SHOWS and RANDOM, sort by name by default, everything the
 * member added to their Watchlist (Jellyfin favourites).
 */
export function WatchlistGrid() {
  useSetPageAccent(ACCENT);
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const isOffline = useOfflineMode();
  const queryClient = useQueryClient();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const [type, setType] = useState<BrowseType>("All");
  const [sortBy, setSortBy] = useState<SortByOption[]>([SortByOption.SortName]);
  const [sortOrder, setSortOrder] = useState<SortOrderOption[]>([
    SortOrderOption.Ascending,
  ]);
  const [randomBusy, setRandomBusy] = useState(false);

  const columns = Math.max(
    2,
    Math.floor((screenWidth - Sizes.gutter * 2 + GRID_GAP) / (100 + GRID_GAP)),
  );
  const cardWidth = Math.floor(
    (screenWidth -
      insets.left -
      insets.right -
      Sizes.gutter * 2 -
      GRID_GAP * (columns - 1)) /
      columns,
  );

  const server = user?.ServerId || api?.basePath;
  const scope = useMemo(
    () => favoriteScope(server, user?.Id),
    [server, user?.Id],
  );

  useFocusEffect(
    useCallback(() => {
      return () => {
        trimToFirstPage(queryClient, scope);
      };
    }, [queryClient, scope]),
  );

  const activeSortBy = sortBy[0] ?? SortByOption.SortName;
  const activeSortOrder = sortOrder[0] ?? SortOrderOption.Ascending;
  const isDefaultQuery =
    type === "All" &&
    activeSortBy === SortByOption.SortName &&
    activeSortOrder === SortOrderOption.Ascending;

  const baseOptions = useMemo(
    () =>
      watchlistGridQueryOptions({
        api,
        userId: user?.Id,
        server,
        type: "All",
        sortBy: "SortName",
        sortOrder: "Ascending",
      }),
    [api, user?.Id, server],
  );

  const baseQuery = useInfiniteQuery(baseOptions);

  const baseItems = useMemo(
    () => baseQuery.data?.pages.flatMap((page) => page.items) ?? EMPTY_ITEMS,
    [baseQuery.data],
  );
  const baseTotal = baseQuery.data?.pages[0]?.total;
  const allLoadedInMemory =
    baseQuery.data !== undefined &&
    baseTotal !== undefined &&
    baseItems.length >= baseTotal;

  const useLocalDerivation =
    !isDefaultQuery && allLoadedInMemory && CLIENT_SORTABLE.has(activeSortBy);

  const derivedItems = useMemo(() => {
    if (isDefaultQuery) return baseItems;
    if (!baseQuery.data) return EMPTY_ITEMS;
    return filterAndSortLocal(baseItems, type, activeSortBy, activeSortOrder);
  }, [
    isDefaultQuery,
    baseQuery.data,
    baseItems,
    type,
    activeSortBy,
    activeSortOrder,
  ]);

  const filteredPlaceholder = useMemo<
    InfiniteData<WatchlistGridPage, number> | undefined
  >(() => {
    if (isDefaultQuery || useLocalDerivation || !baseQuery.data) {
      return undefined;
    }
    return {
      pages: [{ items: derivedItems, total: derivedItems.length }],
      pageParams: [0],
    };
  }, [isDefaultQuery, useLocalDerivation, baseQuery.data, derivedItems]);

  const filteredOptions = useMemo(
    () =>
      watchlistGridQueryOptions({
        api,
        userId: user?.Id,
        server,
        type,
        sortBy: activeSortBy as ItemSortBy,
        sortOrder: activeSortOrder as SortOrder,
      }),
    [api, user?.Id, server, type, activeSortBy, activeSortOrder],
  );

  const filteredQuery = useInfiniteQuery({
    ...filteredOptions,
    enabled: !isDefaultQuery && !useLocalDerivation && Boolean(api && user?.Id),
    placeholderData: filteredPlaceholder,
  });

  const activeQuery =
    isDefaultQuery || useLocalDerivation ? baseQuery : filteredQuery;

  const items = useMemo(() => {
    if (isDefaultQuery) return baseItems;
    if (useLocalDerivation) return derivedItems;
    return (
      filteredQuery.data?.pages.flatMap((page) => page.items) ?? EMPTY_ITEMS
    );
  }, [
    isDefaultQuery,
    useLocalDerivation,
    baseItems,
    derivedItems,
    filteredQuery.data,
  ]);

  const total = useLocalDerivation
    ? derivedItems.length
    : activeQuery.data?.pages[0]?.total;

  const isLoading = activeQuery.isLoading;
  const isFetching = activeQuery.isFetching;
  const isError = activeQuery.isError;
  const hasNextPage = useLocalDerivation ? false : activeQuery.hasNextPage;
  const isPlaceholderData = useLocalDerivation
    ? false
    : activeQuery.isPlaceholderData;
  const fetchNextPage = activeQuery.fetchNextPage;
  const refetch = activeQuery.refetch;

  const hasData =
    isDefaultQuery || useLocalDerivation
      ? baseQuery.data !== undefined
      : filteredQuery.data !== undefined;

  useFocusNavTimingStage("favorites", "tab", "content", hasData);
  useFocusNavTimingStage("favorites", "tab", "full", !isLoading && hasData);

  const { refreshing, onRefresh } = useManualRefresh(() =>
    refetch({ throwOnError: true }),
  );

  // RANDOM: one random title from the Watchlist, opened (never played), as on the TV
  const openRandom = useCallback(async () => {
    if (!api || !user?.Id || randomBusy) return;
    setRandomBusy(true);
    try {
      let item: BaseItemDto | null | undefined = null;
      if (items.length > 0 && total !== undefined && items.length >= total) {
        item = items[Math.floor(Math.random() * items.length)] ?? null;
      } else {
        item = await loadRandomItem(api, {
          userId: user.Id,
          recursive: true,
          isFavorite: true,
          includeItemTypes: WATCHLIST_TYPES[type],
        });
      }
      if (!item) return;
      const navigation = getItemNavigation(item, "(favorites)");
      markNavTap(navigation);
      const card = isOffline ? undefined : holdTappedCard(item);
      if (!isOffline) {
        prefetchItemRoute(queryClient, api, user, item, {
          isOffline,
          isTV: false,
        });
      }
      router.push(
        (card && "params" in navigation
          ? { ...navigation, params: { ...navigation.params, card } }
          : navigation) as any,
      );
      if (!isOffline) {
        for (const uri of titlePageArtworkUris(api, item)) {
          void prefetchServerImage(uri, api.basePath).catch(() => undefined);
        }
      }
    } finally {
      setRandomBusy(false);
    }
  }, [
    api,
    user,
    randomBusy,
    items,
    total,
    type,
    isOffline,
    queryClient,
    router,
  ]);

  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetching && !isPlaceholderData) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetching, isPlaceholderData, fetchNextPage]);

  const handleRetry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left + Sizes.gutter,
      paddingRight: insets.right + Sizes.gutter,
      paddingBottom: 24,
    }),
    [insets.left, insets.right],
  );

  // Cancels the list's gutter so the head rule runs edge to edge
  const header = useMemo(
    () => (
      <View
        style={{
          marginLeft: -(insets.left + Sizes.gutter),
          marginRight: -(insets.right + Sizes.gutter),
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <LoadingLine accent={ACCENT} active={isLoading} />
        <PageHead
          eyebrow={t("favorites.eyebrow")}
          title={t("tabs.favorites")}
          accent={ACCENT}
          trailing={total ? t("favorites.saved_count", { count: total }) : null}
          bleedRule
        />
        <TypeButtonRow
          value={type}
          onChange={setType}
          onRandom={openRandom}
          randomBusy={randomBusy}
        />
        <View style={FILTER_ROW_STYLE}>
          <FilterButton
            accent={ACCENT}
            showValue
            id='watchlist'
            queryKey='sortBy'
            options={SORT_OPTION_KEYS}
            set={setSortBy}
            values={sortBy}
            title={t("library.filters.sort_by")}
            renderItemLabel={renderSortByLabel}
          />
          <FilterButton
            accent={ACCENT}
            showValue
            id='watchlist'
            queryKey='sortOrder'
            options={SORT_ORDER_KEYS}
            set={setSortOrder}
            values={sortOrder}
            title={t("library.filters.sort_order")}
            renderItemLabel={renderSortOrderLabel}
          />
        </View>
        {isError && items.length === 0 ? (
          <View style={ERROR_CONTAINER_STYLE}>
            <Text variant='meta' muted>
              {t("home.section_failed")}
            </Text>
            <Button
              accent={ACCENT}
              variant='border'
              loading={isFetching}
              onPress={handleRetry}
            >
              {t("home.retry")}
            </Button>
          </View>
        ) : null}
      </View>
    ),
    [
      insets.left,
      insets.right,
      isLoading,
      t,
      total,
      type,
      openRandom,
      randomBusy,
      sortBy,
      sortOrder,
      isError,
      items.length,
      isFetching,
      handleRetry,
    ],
  );

  const emptyComponent = useMemo(
    () =>
      isLoading || isError ? null : (
        <EmptyState
          icon='heart'
          accent={ACCENT}
          title={t("favorites.noDataTitle")}
          detail={t("favorites.noData")}
        />
      ),
    [isLoading, isError, t],
  );

  const cardInnerStyle = useMemo(() => ({ width: cardWidth }), [cardWidth]);

  const renderItem = useCallback(
    ({ item, index }: { item: BaseItemDto; index: number }) => (
      <TouchableItemRouter
        item={item}
        style={
          index % columns === 0
            ? CELL_START_STYLE
            : (index + 1) % columns === 0
              ? CELL_END_STYLE
              : CELL_CENTER_STYLE
        }
      >
        <View style={cardInnerStyle}>
          <ItemPoster item={item} width={cardWidth} />
          <ItemCardText item={item} />
        </View>
      </TouchableItemRouter>
    ),
    [columns, cardInnerStyle, cardWidth],
  );

  return (
    <View style={STAGE_STYLE}>
      <FlashList
        data={items}
        numColumns={columns}
        keyExtractor={keyExtractor}
        contentInsetAdjustmentBehavior='automatic'
        ListHeaderComponent={header}
        ListEmptyComponent={emptyComponent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={ACCENT}
            colors={[ACCENT]}
            progressBackgroundColor={NeonBoard.card}
          />
        }
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        drawDistance={GRID_DRAW_DISTANCE}
        overrideProps={GRID_OVERRIDE_PROPS}
        contentContainerStyle={contentContainerStyle}
        renderItem={renderItem}
      />
    </View>
  );
}
