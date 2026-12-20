import { FlashList } from "@shopify/flash-list";
import type React from "react";
import { memo, type PropsWithChildren, useCallback } from "react";
import { Platform, View } from "react-native";
import { SectionHeader } from "@/components/common/SectionHeader";
import { RAIL_GAP } from "@/components/home/ItemCard";
import { Sizes } from "@/constants/neon";
import { useAccent } from "@/utils/atoms/pageAccent";

type SearchItemIdentity = {
  Id?: string | null;
  id?: string | number;
};

type SearchItemWrapperProps<T extends SearchItemIdentity> = {
  items?: T[];
  renderItem: (item: any) => React.ReactElement | null;
  header?: string;
  /** Rule colour: the type colour of the section (movies orange, series yellow, people volt). */
  accent?: string;
  onEndReached?: (() => void) | null | undefined;
};

const CONTAINER_STYLE = { marginBottom: 8 };
const ITEM_WRAPPER_STYLE = { marginRight: RAIL_GAP };
const CONTENT_CONTAINER_STYLE = {
  paddingHorizontal: Sizes.gutter,
  paddingBottom: 8,
};
const ANDROID_DRAW_DISTANCE = Platform.OS === "android" ? 120 : undefined;
const ANDROID_OVERRIDE_PROPS =
  Platform.OS === "android" ? { initialDrawBatchSize: 4 } : undefined;

function extractSearchItemKey<T extends SearchItemIdentity>(
  item: T,
  index: number,
) {
  return String(item.Id ?? item.id ?? index);
}

/**
 * One search result section: a section head on a type-coloured rule with the
 * count, and a horizontal rail of cards on a 12 gutter with a 10 gap.
 */
function SearchItemWrapperInner<T extends SearchItemIdentity>({
  items,
  renderItem,
  header,
  accent: accentProp,
  onEndReached,
}: PropsWithChildren<SearchItemWrapperProps<T>>) {
  const accent = useAccent(accentProp);
  const renderResult = useCallback(
    ({ item }: { item: T }) =>
      item ? <View style={ITEM_WRAPPER_STYLE}>{renderItem(item)}</View> : null,
    [renderItem],
  );
  if (!items || items.length === 0) return null;

  return (
    <View style={CONTAINER_STYLE}>
      {header ? (
        <SectionHeader title={header} accent={accent} count={items.length} />
      ) : null}
      <FlashList
        horizontal
        contentContainerStyle={CONTENT_CONTAINER_STYLE}
        showsHorizontalScrollIndicator={false}
        keyExtractor={extractSearchItemKey}
        data={items}
        drawDistance={ANDROID_DRAW_DISTANCE}
        overrideProps={ANDROID_OVERRIDE_PROPS}
        onEndReachedThreshold={1}
        onEndReached={onEndReached}
        renderItem={renderResult}
      />
    </View>
  );
}

export const SearchItemWrapper = memo(
  SearchItemWrapperInner,
) as typeof SearchItemWrapperInner;
