import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import type React from "react";
import { memo, useMemo } from "react";
import { Text, type TextProps } from "@/components/common/Text";
import {
  useCompletedDownloads,
  useDownloadActions,
} from "@/providers/DownloadProvider";

interface DownloadSizeProps extends TextProps {
  items: BaseItemDto[];
}

/** The on-disk size of a set of downloads; 12 `mid` meta unless a variant is passed. */
export const DownloadSize: React.FC<DownloadSizeProps> = memo(
  function DownloadSize({
    items,
    variant = "meta",
    muted = true,
    ...props
  }: DownloadSizeProps) {
    const downloadedItems = useCompletedDownloads();
    const { getDownloadedItemSize } = useDownloadActions();

    const sizeText = useMemo(() => {
      // Depend on `downloadedItems` so the total updates immediately when an
      // item finishes downloading or is deleted.
      void downloadedItems;
      let total = 0;
      for (const item of items) {
        if (!item.Id) continue;
        const itemSize = getDownloadedItemSize(item.Id);
        if (itemSize) total += itemSize;
      }
      return total.bytesToReadable();
    }, [items, downloadedItems, getDownloadedItemSize]);

    return (
      <Text variant={variant} muted={muted} {...props}>
        {sizeText}
      </Text>
    );
  },
);
