import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi, getTvShowsApi } from "@jellyfin/sdk/lib/utils/api";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  type UseQueryResult,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useAtomValue, useSetAtom } from "jotai";
import { memo, useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, RefreshControl, View } from "react-native";
import { Button } from "@/components/Button";
import { LoadingLine } from "@/components/common/LoadingLine";
import { SectionHeader } from "@/components/common/SectionHeader";
import { Text } from "@/components/common/Text";
import { TouchableItemRouter } from "@/components/common/TouchableItemRouter";
import { ItemCardText } from "@/components/ItemCardText";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import { useHomeIdlePrefetch } from "@/hooks/useHomeIdlePrefetch";
import {
  scrollListToStart,
  useHomeRowPosition,
} from "@/hooks/useHomeRowPosition";
import { useManualRefresh } from "@/hooks/useManualRefresh";
import { useRefreshLibraryOnFocus } from "@/hooks/useRefreshLibraryOnFocus";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import {
  startupReadySessionAtom,
  startupSessionKey,
} from "@/utils/atoms/startupReady";
import { getKidHomeCollections } from "@/utils/jellyfin/kidContentGuard";
import { useFocusNavTimingStage, useNavTimingStage } from "@/utils/navTiming";
import { rowBadges } from "@/utils/streamingCollections";
import { ItemCard, RAIL_GAP, railCardWidth } from "./ItemCard";
import { RailSkeleton } from "./RailSkeleton";

const COLLECTION_DISCOVERY_MS = 3 * 60 * 1000;
const WATCH_AGAIN_STALE_MS = 60 * 1000;
const COLLECTION_PAGE_SIZE = 20;
const CONTINUE_LIMIT = 20;
const WATCH_AGAIN_LIMIT = 40;

const OUTER_CONTENT_STYLE = { paddingBottom: 16 } as const;
const INNER_CONTENT_STYLE = { paddingHorizontal: Sizes.gutter } as const;
const HOME_MVCP = { disabled: true } as const;
const LIST_DRAW_DISTANCE = Platform.OS === "android" ? 120 : 250;
const LIST_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;

type KidHomeRowState = {
  key: string;
  rowKey: string;
  title: string;
  kicker?: string;
  orientation: "horizontal" | "vertical";
  query: UseQueryResult<BaseItemDto[]>;
};

const rowKeyExtractor = (row: KidHomeRowState) => row.key;
const itemKeyExtractor = (item: BaseItemDto) => item.Id ?? "";
const RowSeparator = () => <View style={{ height: 8 }} />;
const RailGap = () => <View style={{ width: RAIL_GAP }} />;

export function KidHome() {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const userId = user?.Id;
  const basePath = api?.basePath;
  // Live server-verified parental rating ceiling. Included in every kidHome
  // query key so tightening a kid's ceiling never serves older cached rows.
  const ceiling = user?.Policy?.MaxParentalRating ?? null;
  const kidEnabled = !!api && !!basePath && !!userId && ceiling != null;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const setStartupReady = useSetAtom(startupReadySessionAtom);
  const scope = startupSessionKey(basePath, userId);
  useSetPageAccent(NeonBoard.home);
  useRefreshLibraryOnFocus();

  const collections = useQuery({
    queryKey: ["kidHome", "collections", basePath, userId, ceiling],
    enabled: kidEnabled,
    staleTime: COLLECTION_DISCOVERY_MS,
    refetchInterval: isFocused ? COLLECTION_DISCOVERY_MS : false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!api || !userId) return [];
      const result = await getKidHomeCollections(api, userId, signal);
      return [
        ...new Map(
          result.flatMap(({ Id, Name }) =>
            Id ? [[Id, { id: Id, name: Name }] as const] : [],
          ),
        ).values(),
      ];
    },
  });

  const continueWatching = useQuery({
    queryKey: ["kidHome", "continue", basePath, userId, ceiling],
    enabled: kidEnabled,
    staleTime: Freshness.progression,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!api || !userId) return [];
      const [resume, nextUp] = await Promise.all([
        getItemsApi(api).getResumeItems(
          {
            userId,
            includeItemTypes: ["Movie", "Episode"],
            mediaTypes: ["Video"],
            limit: CONTINUE_LIMIT,
            imageTypeLimit: 1,
            enableImageTypes: ["Primary", "Backdrop", "Thumb"],
            enableTotalRecordCount: false,
          },
          { signal },
        ),
        getTvShowsApi(api).getNextUp(
          {
            userId,
            enableResumable: false,
            limit: CONTINUE_LIMIT,
            imageTypeLimit: 1,
            enableImageTypes: ["Primary", "Backdrop", "Thumb"],
            enableTotalRecordCount: false,
          },
          { signal },
        ),
      ]);
      const inProgress = resume.data.Items ?? [];
      const seriesInProgress = new Set(inProgress.map((item) => item.SeriesId));
      const items = [
        ...inProgress,
        ...(nextUp.data.Items ?? []).filter(
          (item) => !item.SeriesId || !seriesInProgress.has(item.SeriesId),
        ),
      ];
      const activity = (item: BaseItemDto) =>
        Date.parse(item.UserData?.LastPlayedDate || item.DateCreated || "") ||
        0;
      const unique = new Set<string>();
      return items
        .sort((a, b) => activity(b) - activity(a))
        .filter(({ Id }) => {
          if (!Id || unique.has(Id)) return false;
          unique.add(Id);
          return true;
        })
        .slice(0, CONTINUE_LIMIT);
    },
  });

  const watchAgain = useQuery({
    queryKey: ["kidHome", "watchAgain", basePath, userId, ceiling],
    enabled: kidEnabled,
    staleTime: WATCH_AGAIN_STALE_MS,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!api || !userId) return [];
      const { data } = await getItemsApi(api).getItems(
        {
          userId,
          includeItemTypes: ["Movie", "Series"],
          recursive: true,
          isPlayed: true,
          enableUserData: true,
          sortBy: ["DatePlayed"],
          sortOrder: ["Descending"],
          limit: WATCH_AGAIN_LIMIT,
          fields: ["RecursiveItemCount"],
          imageTypeLimit: 1,
          enableImageTypes: ["Primary", "Backdrop", "Thumb"],
          enableTotalRecordCount: false,
        },
        { signal },
      );
      // Jellyfin also calls a series played when it has no visible episodes.
      return (data.Items ?? []).filter(
        (item) =>
          item.Type !== "Series" ||
          item.RecursiveItemCount == null ||
          (item.RecursiveItemCount > 0 && item.UserData?.Played === true),
      );
    },
  });

  const discovered = collections.data ?? [];
  const collectionRows = useQueries({
    queries: discovered.map((collection) => ({
      queryKey: [
        "kidHome",
        "collection",
        basePath,
        userId,
        ceiling,
        collection.id,
      ],
      enabled: kidEnabled,
      staleTime: COLLECTION_DISCOVERY_MS,
      refetchOnWindowFocus: false,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        if (!api || !userId) return [];
        const load = async (startIndex: number) =>
          (
            await getItemsApi(api).getItems(
              {
                userId,
                parentId: collection.id,
                startIndex,
                limit: COLLECTION_PAGE_SIZE,
                imageTypeLimit: 1,
                enableImageTypes: ["Primary", "Backdrop", "Thumb"],
                enableTotalRecordCount: false,
              },
              { signal },
            )
          ).data.Items ?? [];
        const first = await load(0);
        // A full page can be filtered out even if the collection has more.
        return first.length ? first : load(COLLECTION_PAGE_SIZE);
      },
    })),
  });

  const { refreshing, onRefresh } = useManualRefresh(() =>
    queryClient.invalidateQueries({ queryKey: ["kidHome"] }),
  );

  useEffect(() => {
    if (!isFocused || !scope) return;
    const frame = requestAnimationFrame(() => setStartupReady(scope));
    return () => cancelAnimationFrame(frame);
  }, [isFocused, scope, setStartupReady]);

  const rows: KidHomeRowState[] = [
    {
      key: "continue",
      rowKey: `${scope ?? ""}:${ceiling ?? ""}:continue`,
      title: t("home.continue_watching"),
      kicker: t("home.kicker_next_up"),
      orientation: "horizontal",
      query: continueWatching,
    },
    {
      key: "watchAgain",
      rowKey: `${scope ?? ""}:${ceiling ?? ""}:watchAgain`,
      title: t("home.kid_watch_again"),
      orientation: "vertical",
      query: watchAgain,
    },
    ...discovered.map(({ id, name }, index) => ({
      key: id,
      rowKey: `${scope ?? ""}:${ceiling ?? ""}:${id}`,
      title: name || t("home.kid_collection"),
      orientation: "vertical" as const,
      query: collectionRows[index],
    })),
  ];

  const queries = [...rows.map(({ query }) => query), collections];
  const loading = queries.some((query) => query.isLoading);
  const failed = queries.some((query) => query.isError);
  const hasItems = rows.some(({ query }) => !!query.data?.length);

  // Visible rows: show skeletons while loading (eliminates blank stage), then
  // keep rows with items once settled.
  const visibleRows = rows.filter(
    ({ query }) => query.isLoading || (query.data?.length ?? 0) > 0,
  );

  const kidHasContent = hasItems;
  const kidFullReady =
    kidEnabled &&
    !collections.isLoading &&
    !continueWatching.isLoading &&
    !watchAgain.isLoading &&
    collectionRows.every((q) => !q.isLoading);
  useNavTimingStage("home-cold", "cold", "content", kidHasContent);
  useNavTimingStage("home-cold", "cold", "full", kidFullReady);
  useNavTimingStage("home-switch", userId, "content", kidHasContent);
  useNavTimingStage("home-switch", userId, "full", kidFullReady);
  useFocusNavTimingStage("home", "tab", "content", kidHasContent);
  useFocusNavTimingStage("home", "tab", "full", kidFullReady);

  // Kid-safe idle warmer: ONLY top 2 Continue Watching items with gcTime: 0.
  useHomeIdlePrefetch({
    enabled: isFocused && kidEnabled,
    aboveFoldSettled: kidFullReady,
    isKid: true,
    continueItems: continueWatching.data,
  });

  const renderRow = useCallback(
    ({ item: row }: { item: KidHomeRowState }) => (
      <KidHomeRow
        rowKey={row.rowKey}
        title={row.title}
        kicker={row.kicker}
        orientation={row.orientation}
        items={row.query.data}
        isLoading={row.query.isLoading}
      />
    ),
    [],
  );

  const footer = useMemo(() => {
    if (failed) {
      return (
        <View style={{ paddingHorizontal: Sizes.gutter, gap: 8, marginTop: 8 }}>
          <Text variant='meta' muted>
            {t("home.section_failed")}
          </Text>
          <Button variant='border' loading={refreshing} onPress={onRefresh}>
            {t("home.retry")}
          </Button>
        </View>
      );
    }
    if (!loading && !hasItems) {
      return (
        <Text variant='body' muted style={{ padding: Sizes.gutter }}>
          {t("home.kid_empty")}
        </Text>
      );
    }
    return null;
  }, [failed, loading, hasItems, refreshing, onRefresh, t]);

  return (
    <View style={{ flex: 1, backgroundColor: NeonBoard.stage }}>
      <LoadingLine active={loading} />
      <FlashList
        data={visibleRows}
        keyExtractor={rowKeyExtractor}
        getItemType={rowKeyExtractor}
        renderItem={renderRow}
        nestedScrollEnabled
        contentInsetAdjustmentBehavior='automatic'
        contentContainerStyle={OUTER_CONTENT_STYLE}
        ItemSeparatorComponent={RowSeparator}
        ListFooterComponent={footer}
        drawDistance={LIST_DRAW_DISTANCE}
        overrideProps={LIST_OVERRIDE_PROPS}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={NeonBoard.volt}
            colors={[NeonBoard.volt]}
            progressBackgroundColor={NeonBoard.card}
          />
        }
      />
    </View>
  );
}

const KidHomeRow = memo<{
  rowKey: string;
  title: string;
  kicker?: string;
  orientation: "horizontal" | "vertical";
  items: BaseItemDto[] | undefined;
  isLoading: boolean;
}>(function KidHomeRow({
  rowKey,
  title,
  kicker,
  orientation,
  items,
  isLoading,
}) {
  const safeItems = items ?? EMPTY_KID_ITEMS;
  const itemKeys = useMemo(
    () => safeItems.map((item) => item.Id ?? ""),
    [safeItems],
  );
  const rowPosition = useHomeRowPosition<FlashListRef<BaseItemDto>>(
    rowKey,
    itemKeys,
    scrollListToStart,
  );
  const badgeFor = useMemo(() => rowBadges(safeItems), [safeItems]);
  const cardStyle = useMemo(
    () => ({ width: railCardWidth(orientation) }),
    [orientation],
  );
  const extras = useMemo(
    () => ({ orientation, badgeFor, cardStyle }),
    [orientation, badgeFor, cardStyle],
  );
  const renderItem = useCallback(
    ({ item }: { item: BaseItemDto }) => (
      <TouchableItemRouter item={item} style={extras.cardStyle}>
        <ItemCard
          item={item}
          orientation={extras.orientation}
          badge={extras.badgeFor(item)}
        />
        <ItemCardText item={item} />
      </TouchableItemRouter>
    ),
    [extras],
  );

  if (!isLoading && safeItems.length === 0) return null;

  return (
    <View>
      <SectionHeader
        title={title}
        kicker={kicker}
        count={isLoading ? undefined : safeItems.length}
      />
      {isLoading ? (
        <RailSkeleton orientation={orientation} />
      ) : (
        <FlashList
          ref={rowPosition.ref}
          onLoad={rowPosition.onReady}
          onContentSizeChange={rowPosition.flush}
          maintainVisibleContentPosition={
            rowPosition.home ? HOME_MVCP : undefined
          }
          horizontal
          data={safeItems}
          keyExtractor={itemKeyExtractor}
          renderItem={renderItem}
          extraData={extras}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={INNER_CONTENT_STYLE}
          ItemSeparatorComponent={RailGap}
          drawDistance={LIST_DRAW_DISTANCE}
          overrideProps={LIST_OVERRIDE_PROPS}
        />
      )}
    </View>
  );
});

const EMPTY_KID_ITEMS: BaseItemDto[] = [];
