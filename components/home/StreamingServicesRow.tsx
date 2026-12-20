import { Feather } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/Button";
import { useMenuActionSheet } from "@/components/common/ActionSheetCard";
import { ItemImage } from "@/components/common/ItemImage";
import { SectionHeader } from "@/components/common/SectionHeader";
import { Text } from "@/components/common/Text";
import { TouchableItemRouter } from "@/components/common/TouchableItemRouter";
import { RAIL_GAP, railCardWidth } from "@/components/home/ItemCard";
import { RailSkeleton } from "@/components/home/RailSkeleton";
import { NeonBoard } from "@/constants/Colors";
import { Scrims, Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import {
  scrollListToStart,
  useHomeRowPosition,
} from "@/hooks/useHomeRowPosition";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { ImageWidths, POSTER_QUALITY } from "@/utils/imageSizes";
import { loadStreamingCollections } from "@/utils/streamingCollections";
import { loadStreamingOrder, saveStreamingOrder } from "@/utils/streamingOrder";

interface Props {
  queryKey: (string | undefined)[];
  onSettled?: () => void;
}

const WIDTH = railCardWidth("vertical");
const HEIGHT = Math.round(WIDTH * 1.5);
const DEFAULT_TRANSITION = Platform.isTV ? 300 : 0;
const CONTENT_CONTAINER_STYLE = { paddingHorizontal: Sizes.gutter } as const;
const HOME_MVCP = { disabled: true } as const;
const DRAW_DISTANCE = Platform.OS === "android" ? 120 : 250;
const OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;
const EMPTY_ITEMS: BaseItemDto[] = [];
const CARD_TOUCH_STYLE = { width: WIDTH } as const;
const CARD_FRAME_STYLE = {
  width: WIDTH,
  height: HEIGHT,
  borderWidth: 1,
  borderColor: NeonBoard.line2,
  backgroundColor: NeonBoard.card2,
  overflow: "hidden",
} as const;
const FULL_IMAGE_STYLE = { width: "100%", height: "100%" } as const;

const railKeyExtractor = (item: BaseItemDto) => item.Id ?? "";
const RailGap = () => <View style={{ width: RAIL_GAP }} />;

/**
 * Home's Streaming Services row, as on WeaselPlex TV: "COLLECTIONS" over
 * "STREAMING SERVICES" in the Collections yellow, every collection tagged as a
 * streaming service in the server's order, each with the owner's poster. Long
 * press a service to reorder the row or reset it; the order is saved on this
 * device for this member, as on the TV.
 */
export const StreamingServicesRow = memo<Props>(function StreamingServicesRow({
  queryKey,
  onSettled,
}) {
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  // The iPhone's action-sheet card on Android phones too (parity Q2).
  const { showActionSheetWithOptions, actionSheet } = useMenuActionSheet();
  const [reordering, setReordering] = useState<BaseItemDto[] | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api && user?.Id
        ? loadStreamingCollections(
            api,
            user.Id,
            signal,
            loadStreamingOrder(user.Id),
          )
        : Promise.resolve([]),
    enabled: !!api && !!user?.Id,
    staleTime: Freshness.catalog,
    refetchOnWindowFocus: false,
  });

  const settledRef = useRef(false);
  useEffect(() => {
    if (!settledRef.current && !isLoading && (data !== undefined || isError)) {
      settledRef.current = true;
      onSettled?.();
    }
  }, [isLoading, data, isError, onSettled]);

  const rowKey = useMemo(() => JSON.stringify(queryKey), [queryKey]);
  const items = data ?? EMPTY_ITEMS;
  const itemKeys = useMemo(() => items.map((item) => item.Id ?? ""), [items]);
  const rowPosition = useHomeRowPosition<FlashListRef<BaseItemDto>>(
    rowKey,
    itemKeys,
    scrollListToStart,
  );

  const saveOrder = useCallback(
    (ids: string[]) => {
      if (!user?.Id) return;
      saveStreamingOrder(user.Id, ids);
      queryClient.invalidateQueries({ queryKey });
    },
    [queryClient, queryKey, user?.Id],
  );

  const showMenu = useCallback(() => {
    const options = [
      t("home.streaming_reorder"),
      t("home.streaming_reset_order"),
      t("common.cancel"),
    ];
    showActionSheetWithOptions(
      {
        options,
        cancelButtonIndex: 2,
      },
      (index) => {
        if (index === 0) setReordering(data ?? []);
        if (index === 1) saveOrder([]);
      },
    );
  }, [data, saveOrder, showActionSheetWithOptions, t]);

  const renderRailItem = useCallback(
    ({ item }: { item: BaseItemDto }) => (
      <TouchableItemRouter
        item={item}
        onLongPress={showMenu}
        accessible
        accessibilityRole='button'
        accessibilityLabel={item.Name ?? undefined}
        style={CARD_TOUCH_STYLE}
      >
        {/* The owner's poster card for the service, from the server */}
        <View style={CARD_FRAME_STYLE}>
          <ItemImage
            item={item}
            variant='Primary'
            width={ImageWidths.posterCanonical}
            quality={POSTER_QUALITY}
            transition={DEFAULT_TRANSITION}
            style={FULL_IMAGE_STYLE}
          />
        </View>
      </TouchableItemRouter>
    ),
    [showMenu],
  );

  // Collapse only after loading settles empty; while loading, reserve vertical
  // height with RailSkeleton so FlashList doesn't pull below-the-fold JustWatch
  // rows into the initial viewport and cause layout jumps.
  if (!isLoading && items.length === 0) return null;

  const move = (from: number, to: number) => {
    setReordering((current) => {
      if (!current || to < 0 || to >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  return (
    <View>
      <SectionHeader
        kicker={t("home.kicker_collections")}
        title={t("home.streaming")}
        accent={NeonBoard.collections}
      />
      {isLoading ? (
        <RailSkeleton
          orientation='vertical'
          width={WIDTH}
          height={HEIGHT}
          imageOnly
        />
      ) : (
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
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={CONTENT_CONTAINER_STYLE}
          ItemSeparatorComponent={RailGap}
          drawDistance={DRAW_DISTANCE}
          overrideProps={OVERRIDE_PROPS}
        />
      )}
      {actionSheet}
      {reordering !== null && (
        <Modal
          visible
          transparent
          animationType='slide'
          onRequestClose={() => setReordering(null)}
        >
          <Pressable
            style={{ flex: 1, backgroundColor: Scrims.modal }}
            onPress={() => setReordering(null)}
          />
          <View
            style={{
              backgroundColor: NeonBoard.card,
              borderTopWidth: 2,
              borderTopColor: NeonBoard.collections,
              paddingBottom: insets.bottom + 12,
              maxHeight: "75%",
            }}
          >
            <View style={{ paddingHorizontal: Sizes.gutter, paddingTop: 14 }}>
              <Text variant='kicker' accent='#FFFF33'>
                {t("home.streaming")}
              </Text>
              <Text variant='section' accent='#FFFFFF'>
                {t("home.streaming_reorder")}
              </Text>
            </View>
            <ScrollView style={{ marginTop: 8 }}>
              {reordering.map((item, index) => (
                <View
                  key={item.Id}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingHorizontal: Sizes.gutter,
                    height: 52,
                    borderBottomWidth: 1,
                    borderBottomColor: NeonBoard.line,
                  }}
                >
                  <Text
                    variant='rowTitle'
                    style={{ flex: 1 }}
                    numberOfLines={1}
                  >
                    {item.Name}
                  </Text>
                  <TouchableOpacity
                    onPress={() => move(index, index - 1)}
                    disabled={index === 0}
                    accessibilityLabel={t("home.streaming_move_up", {
                      name: item.Name,
                    })}
                    hitSlop={6}
                    style={{ padding: 8, opacity: index === 0 ? 0.3 : 1 }}
                  >
                    <Feather
                      name='chevron-up'
                      size={22}
                      color={NeonBoard.text}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => move(index, index + 1)}
                    disabled={index === reordering.length - 1}
                    accessibilityLabel={t("home.streaming_move_down", {
                      name: item.Name,
                    })}
                    hitSlop={6}
                    style={{
                      padding: 8,
                      opacity: index === reordering.length - 1 ? 0.3 : 1,
                    }}
                  >
                    <Feather
                      name='chevron-down'
                      size={22}
                      color={NeonBoard.text}
                    />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
            <View
              style={{
                flexDirection: "row",
                gap: 12,
                paddingHorizontal: Sizes.gutter,
                paddingTop: 14,
              }}
            >
              <Button
                variant='border'
                compact
                className='flex-1'
                onPress={() => setReordering(null)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                compact
                accent={NeonBoard.collections}
                className='flex-1'
                onPress={() => {
                  saveOrder(
                    reordering
                      .map((item) => item.Id)
                      .filter((id): id is string => !!id),
                  );
                  setReordering(null);
                }}
              >
                {t("home.streaming_save_order")}
              </Button>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
});
