import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import type { FC } from "react";
import { useCallback, useRef, useState } from "react";
import { View, type ViewProps } from "react-native";
import { HeaderIcon } from "@/components/common/HeaderIcon";
import { SquareButton } from "@/components/SquareButton";
import {
  WatchlistSheet,
  type WatchlistSheetRef,
} from "@/components/watchlists/WatchlistSheet";
import {
  useItemInWatchlists,
  useStreamystatsEnabled,
} from "@/hooks/useWatchlists";

interface Props extends ViewProps {
  item: BaseItemDto;
}

export const AddToWatchlist: FC<Props> = ({ item, ...props }) => {
  const streamystatsEnabled = useStreamystatsEnabled();
  const sheetRef = useRef<WatchlistSheetRef>(null);
  const [initialSheetItem, setInitialSheetItem] = useState<BaseItemDto | null>(
    null,
  );

  const { data: watchlistsContainingItem } = useItemInWatchlists(item.Id);
  const isInAnyWatchlist = (watchlistsContainingItem?.length ?? 0) > 0;

  const handlePress = useCallback(() => {
    if (sheetRef.current) {
      sheetRef.current.open(item);
      return;
    }
    setInitialSheetItem(item);
  }, [item]);

  // Don't render if Streamystats is not enabled
  if (!streamystatsEnabled) return null;

  return (
    <View {...props}>
      <SquareButton size='large' onPress={handlePress}>
        <HeaderIcon name={isInAnyWatchlist ? "watchlisted" : "watchlist"} />
      </SquareButton>
      {initialSheetItem !== null && (
        <WatchlistSheet ref={sheetRef} initialItem={initialSheetItem} />
      )}
    </View>
  );
};
