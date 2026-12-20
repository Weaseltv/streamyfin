import { Ionicons } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList } from "@shopify/flash-list";
import { useLocalSearchParams, useNavigation } from "expo-router";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useConfirmDialog } from "@/components/common/ConfirmDialog";
import { EmptyState } from "@/components/common/EmptyState";
import {
  HeaderButton,
  HeaderButtonGroup,
} from "@/components/common/HeaderButton";
import { HeaderIcon } from "@/components/common/HeaderIcon";
import { LoadingLine } from "@/components/common/LoadingLine";
import { PageHead } from "@/components/common/PageHead";
import { Text } from "@/components/common/Text";
import {
  getItemNavigation,
  TouchableItemRouter,
} from "@/components/common/TouchableItemRouter";
import { ItemCardText } from "@/components/ItemCardText";
import { ItemPoster } from "@/components/posters/ItemPoster";
import { TVPosterCard } from "@/components/tv/TVPosterCard";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { useScaledTVPosterSizes } from "@/constants/TVPosterSizes";
import { useScaledTVTypography } from "@/constants/TVTypography";
import useRouter from "@/hooks/useAppRouter";
import { useManualRefresh } from "@/hooks/useManualRefresh";
import { useTVItemActionModal } from "@/hooks/useTVItemActionModal";
import {
  useDeleteWatchlist,
  useRemoveFromWatchlist,
} from "@/hooks/useWatchlistMutations";
import {
  useWatchlistDetailQuery,
  useWatchlistItemsQuery,
} from "@/hooks/useWatchlists";
import { userAtom } from "@/providers/JellyfinProvider";
import { useStackHeaderRight } from "@/utils/customHeaderSlot";
import type { StreamystatsWatchlist } from "@/utils/streamystats/types";

const TV_ITEM_GAP = 20;
const TV_HORIZONTAL_PADDING = 60;
const GRID_DRAW_DISTANCE = Platform.OS === "android" ? 140 : 250;
const GRID_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 5 } : undefined;
const EMPTY_ITEMS: BaseItemDto[] = [];

const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage };
const HEADER_CONTAINER_STYLE = { marginBottom: 12 };
const DESCRIPTION_STYLE = {
  paddingHorizontal: Sizes.gutter,
  paddingTop: 10,
};
const ITEM_TOUCH_STYLE = { width: "100%" as const, marginBottom: 4 };
const COL_START_STYLE = {
  alignSelf: "flex-start" as const,
  width: "89%" as const,
};
const COL_CENTER_STYLE = {
  alignSelf: "center" as const,
  width: "89%" as const,
};
const COL_END_STYLE = {
  alignSelf: "flex-end" as const,
  width: "89%" as const,
};
const SEPARATOR_STYLE = { width: 10, height: 10 };

const GridSeparator = () => <View style={SEPARATOR_STYLE} />;

const keyExtractor = (item: BaseItemDto) => item.Id || "";

/**
 * Isolated TV detail view so `useScaledTVTypography`, `useScaledTVPosterSizes`,
 * and `useTVItemActionModal` are never called on phones.
 */
function TVWatchlistDetailView({
  watchlist,
  items,
  itemsLoading,
  isOwner,
  insets,
}: {
  watchlist: StreamystatsWatchlist;
  items: BaseItemDto[] | undefined;
  itemsLoading: boolean;
  isOwner: boolean;
  insets: { top: number; bottom: number; left: number; right: number };
}) {
  const typography = useScaledTVTypography();
  const posterSizes = useScaledTVPosterSizes();
  const { showItemActions } = useTVItemActionModal();
  const router = useRouter();
  const { t } = useTranslation();

  const renderTVItem = useCallback(
    (item: BaseItemDto, index: number) => {
      const handlePress = () => {
        const navigationTarget = getItemNavigation(item, "(watchlists)");
        router.push(navigationTarget as any);
      };

      return (
        <TVPosterCard
          key={item.Id}
          item={item}
          orientation='vertical'
          onPress={handlePress}
          onLongPress={() => showItemActions(item)}
          hasTVPreferredFocus={index === 0}
          width={posterSizes.poster}
        />
      );
    },
    [router, showItemActions, posterSizes.poster],
  );

  if (itemsLoading) {
    return (
      <View className='flex-1 items-center justify-center'>
        <ActivityIndicator size='large' />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{
        paddingTop: insets.top + 100,
        paddingBottom: insets.bottom + 60,
        paddingHorizontal: insets.left + TV_HORIZONTAL_PADDING,
      }}
    >
      {/* Header */}
      <View
        style={{
          alignItems: "center",
          marginBottom: 32,
          paddingBottom: 24,
          borderBottomWidth: 1,
          borderBottomColor: "rgba(255,255,255,0.1)",
        }}
      >
        {watchlist.description && (
          <Text
            style={{
              fontSize: typography.body,
              color: "#9CA3AF",
              marginBottom: 16,
              textAlign: "center",
            }}
          >
            {watchlist.description}
          </Text>
        )}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 24,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name='film-outline' size={20} color='#9ca3af' />
            <Text style={{ fontSize: typography.callout, color: "#9CA3AF" }}>
              {items?.length ?? 0}{" "}
              {(items?.length ?? 0) === 1
                ? t("watchlists.item")
                : t("watchlists.items")}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons
              name={
                watchlist.isPublic ? "globe-outline" : "lock-closed-outline"
              }
              size={20}
              color='#9ca3af'
            />
            <Text style={{ fontSize: typography.callout, color: "#9CA3AF" }}>
              {watchlist.isPublic
                ? t("watchlists.public")
                : t("watchlists.private")}
            </Text>
          </View>
          {!isOwner && (
            <Text style={{ fontSize: typography.callout, color: "#737373" }}>
              {t("watchlists.by_owner")}
            </Text>
          )}
        </View>
      </View>

      {/* Grid with flexWrap */}
      {!items || items.length === 0 ? (
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 100,
          }}
        >
          <Ionicons name='film-outline' size={48} color='#4b5563' />
          <Text
            style={{
              fontSize: typography.body,
              color: "#9CA3AF",
              textAlign: "center",
              marginTop: 16,
            }}
          >
            {t("watchlists.empty_watchlist")}
          </Text>
        </View>
      ) : (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            justifyContent: "center",
            gap: TV_ITEM_GAP,
          }}
        >
          {items.map((item, index) => renderTVItem(item, index))}
        </View>
      )}
    </ScrollView>
  );
}

export default function WatchlistDetailScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { watchlistId } = useLocalSearchParams<{ watchlistId: string }>();
  const user = useAtomValue(userAtom);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isPortrait = screenHeight >= screenWidth;

  const watchlistIdNum = watchlistId
    ? Number.parseInt(watchlistId, 10)
    : undefined;

  const nrOfCols = useMemo(() => {
    // TV uses flexWrap, so nrOfCols is just for mobile
    if (Platform.isTV) return 1;
    if (screenWidth < 300) return 2;
    if (screenWidth < 500) return 3;
    if (screenWidth < 800) return 5;
    if (screenWidth < 1000) return 6;
    if (screenWidth < 1500) return 7;
    return 6;
  }, [screenWidth]);

  const {
    data: watchlist,
    isLoading: watchlistLoading,
    refetch: refetchWatchlist,
  } = useWatchlistDetailQuery(watchlistIdNum);

  const {
    data: items,
    isLoading: itemsLoading,
    refetch: refetchItems,
  } = useWatchlistItemsQuery(watchlistIdNum);

  const deleteWatchlist = useDeleteWatchlist();
  const removeFromWatchlist = useRemoveFromWatchlist();
  const { confirm, dialog } = useConfirmDialog();

  const isOwner = useMemo(
    () => watchlist?.userId === user?.Id,
    [watchlist?.userId, user?.Id],
  );

  const handleDelete = useCallback(() => {
    const onConfirm = async () => {
      if (watchlistIdNum) {
        await deleteWatchlist.mutateAsync(watchlistIdNum);
        router.back();
      }
    };
    if (Platform.isTV) {
      Alert.alert(
        t("watchlists.delete_confirm_title"),
        t("watchlists.delete_confirm_message", { name: watchlist?.name }),
        [
          { text: t("watchlists.cancel_button"), style: "cancel" },
          {
            text: t("watchlists.delete_button"),
            style: "destructive",
            onPress: onConfirm,
          },
        ],
      );
      return;
    }
    confirm({
      title: t("watchlists.delete_confirm_title"),
      message: t("watchlists.delete_confirm_message", {
        name: watchlist?.name,
      }),
      confirmLabel: t("watchlists.delete_button"),
      cancelLabel: t("watchlists.cancel_button"),
      destructive: true,
      onConfirm,
    });
  }, [deleteWatchlist, watchlistIdNum, watchlist?.name, router, t, confirm]);

  // Set up header title and isolated right actions
  useEffect(() => {
    navigation.setOptions({
      headerTitle: watchlist?.name || "",
    });
  }, [navigation, watchlist?.name]);

  useStackHeaderRight(
    isOwner
      ? () => (
          <HeaderButtonGroup>
            <HeaderButton
              onPress={() =>
                router.push(`/(auth)/(tabs)/(watchlists)/edit/${watchlistId}`)
              }
            >
              <HeaderIcon name='edit' />
            </HeaderButton>
            <HeaderButton onPress={handleDelete}>
              <HeaderIcon name='delete' tintColor={NeonBoard.red} />
            </HeaderButton>
          </HeaderButtonGroup>
        )
      : undefined,
    [isOwner, watchlistId, router, handleDelete],
  );

  const { refreshing, onRefresh: handleRefresh } = useManualRefresh(
    async () => {
      await Promise.all([
        refetchWatchlist({ throwOnError: true }),
        refetchItems({ throwOnError: true }),
      ]);
    },
  );

  const handleRemoveItem = useCallback(
    (item: BaseItemDto) => {
      if (!watchlistIdNum || !item.Id) return;

      const onConfirm = async () => {
        await removeFromWatchlist.mutateAsync({
          watchlistId: watchlistIdNum,
          itemId: item.Id!,
          watchlistName: watchlist?.name,
        });
      };
      if (Platform.isTV) {
        Alert.alert(
          t("watchlists.remove_item_title"),
          t("watchlists.remove_item_message", { name: item.Name }),
          [
            { text: t("watchlists.cancel_button"), style: "cancel" },
            {
              text: t("watchlists.remove_button"),
              style: "destructive",
              onPress: onConfirm,
            },
          ],
        );
        return;
      }
      confirm({
        title: t("watchlists.remove_item_title"),
        message: t("watchlists.remove_item_message", { name: item.Name }),
        confirmLabel: t("watchlists.remove_button"),
        cancelLabel: t("watchlists.cancel_button"),
        destructive: true,
        onConfirm,
      });
    },
    [removeFromWatchlist, watchlistIdNum, watchlist?.name, t, confirm],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: BaseItemDto; index: number }) => (
      <TouchableItemRouter
        key={item.Id}
        style={ITEM_TOUCH_STYLE}
        item={item}
        onLongPress={isOwner ? () => handleRemoveItem(item) : undefined}
      >
        <View
          style={
            isPortrait
              ? index % nrOfCols === 0
                ? COL_END_STYLE
                : (index + 1) % nrOfCols === 0
                  ? COL_START_STYLE
                  : COL_CENTER_STYLE
              : COL_CENTER_STYLE
          }
        >
          <ItemPoster item={item} />
          <ItemCardText item={item} />
        </View>
      </TouchableItemRouter>
    ),
    [isOwner, handleRemoveItem, isPortrait, nrOfCols],
  );

  const itemCount = items?.length ?? watchlist?.itemCount ?? 0;

  // Page head: eyebrow "n items · Public · By another user", the name, and
  // the description under the rule.
  const ListHeader = useMemo(
    () =>
      watchlist ? (
        <View style={HEADER_CONTAINER_STYLE}>
          <PageHead
            eyebrow={[
              t("watchlists.items_count", { count: itemCount }),
              watchlist.isPublic
                ? t("watchlists.public")
                : t("watchlists.private"),
              !isOwner ? t("watchlists.by_owner") : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            title={watchlist.name}
          />
          {watchlist.description && (
            <Text variant='body' muted style={DESCRIPTION_STYLE}>
              {watchlist.description}
            </Text>
          )}
        </View>
      ) : null,
    [watchlist, itemCount, isOwner, t],
  );

  const EmptyComponent = useMemo(
    () =>
      itemsLoading ? null : (
        <EmptyState
          icon='list'
          title={t("watchlists.empty_watchlist")}
          detail={isOwner ? t("watchlists.empty_watchlist_hint") : null}
        />
      ),
    [itemsLoading, isOwner, t],
  );

  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: 24,
      paddingLeft: insets.left,
      paddingRight: insets.right,
    }),
    [insets.left, insets.right],
  );

  const extraData = useMemo(
    () => ({ isPortrait, nrOfCols }),
    [isPortrait, nrOfCols],
  );

  if (!watchlist && watchlistLoading) {
    if (Platform.isTV) {
      return (
        <View className='flex-1 items-center justify-center'>
          <ActivityIndicator size='large' />
        </View>
      );
    }
    return (
      <View style={STAGE_STYLE}>
        <LoadingLine active />
      </View>
    );
  }

  if (!watchlist) {
    return (
      <View className='flex-1 items-center justify-center px-8'>
        <Text variant='body' muted>
          {t("watchlists.not_found")}
        </Text>
      </View>
    );
  }

  // TV layout with ScrollView + flexWrap
  if (Platform.isTV) {
    return (
      <TVWatchlistDetailView
        watchlist={watchlist}
        items={items}
        itemsLoading={itemsLoading}
        isOwner={isOwner}
        insets={insets}
      />
    );
  }

  // Mobile layout with FlashList (no `key={orientation}` remount!)
  return (
    <View style={STAGE_STYLE}>
      <LoadingLine active={itemsLoading} />
      <FlashList
        data={items ?? EMPTY_ITEMS}
        numColumns={nrOfCols}
        contentInsetAdjustmentBehavior='automatic'
        ListHeaderComponent={ListHeader}
        ListEmptyComponent={EmptyComponent}
        extraData={extraData}
        keyExtractor={keyExtractor}
        drawDistance={GRID_DRAW_DISTANCE}
        overrideProps={GRID_OVERRIDE_PROPS}
        onEndReachedThreshold={0.5}
        contentContainerStyle={contentContainerStyle}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={NeonBoard.volt}
            colors={[NeonBoard.volt]}
            progressBackgroundColor={NeonBoard.card}
          />
        }
        renderItem={renderItem}
        ItemSeparatorComponent={GridSeparator}
      />
      {dialog}
    </View>
  );
}
