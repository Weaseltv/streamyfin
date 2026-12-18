import { Feather } from "@expo/vector-icons";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { Image } from "expo-image";
import type React from "react";
import { memo, useCallback, useMemo } from "react";
import { View } from "react-native";
import { DownloadSize } from "@/components/downloads/DownloadSize";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { useConfirmDelete } from "@/hooks/useConfirmDelete";
import { useDownloadActions } from "@/providers/DownloadProvider";
import { resolveDownloadedThumbnailUri } from "@/providers/Downloads/fileOperations";
import { formatEpisodeNumber } from "@/utils/episodes";
import { runtimeTicksToMinutes } from "@/utils/time";
import { Text } from "../common/Text";
import { TouchableItemRouter } from "../common/TouchableItemRouter";

const POSTER = { w: 40, h: 58 };
/** Episode stills are 16:9; same height as the poster, wider box. */
const STILL = { w: 103, h: 58 };
const ROW = 60;
const FULL_IMAGE_STYLE = { width: "100%", height: "100%" } as const;
const ROW_STYLE = {
  minHeight: ROW,
  flexDirection: "row" as const,
  alignItems: "center" as const,
  paddingLeft: Sizes.rowLead,
  paddingRight: Sizes.gutter,
  paddingVertical: 6,
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
};

interface MovieCardProps {
  item: BaseItemDto;
  sizeBytes?: number;
}

/**
 * A downloaded movie, episode or other single item as a 60 hairline row:
 * artwork (40×58 poster, or a 103×58 still for episodes), title,
 * "2026 · 2h 0m · 1.4 GB" meta ("S1:E2 · 42m · 150 MB" for episodes), the
 * green `download` glyph and a chevron. Long press asks to delete it.
 */
export const MovieCard: React.FC<MovieCardProps> = memo(function MovieCard({
  item,
  sizeBytes,
}: MovieCardProps) {
  const { deleteFile } = useDownloadActions();
  const confirmDelete = useConfirmDelete();

  const isEpisode = item.Type === "Episode";
  const art = isEpisode ? STILL : POSTER;
  const thumbnailUri = useMemo(
    () => resolveDownloadedThumbnailUri(item?.Id),
    [item?.Id],
  );
  const imageSource = useMemo(
    () => (thumbnailUri ? { uri: thumbnailUri } : undefined),
    [thumbnailUri],
  );
  const sizeItems = useMemo(
    () => (sizeBytes === undefined ? [item] : null),
    [item, sizeBytes],
  );

  const handleDeleteFile = useCallback(() => {
    if (item.Id) {
      deleteFile(item.Id);
    }
  }, [deleteFile, item.Id]);

  const showActionSheet = useCallback(
    () =>
      confirmDelete({
        title: item.Name ?? undefined,
        onConfirm: handleDeleteFile,
      }),
    [confirmDelete, handleDeleteFile, item.Name],
  );

  return (
    <TouchableItemRouter
      onLongPress={showActionSheet}
      item={item}
      style={ROW_STYLE}
    >
      <View
        style={{
          width: art.w,
          height: art.h,
          backgroundColor: NeonBoard.card2,
          borderWidth: 1,
          borderColor: NeonBoard.line,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {imageSource ? (
          <Image
            source={imageSource}
            recyclingKey={item.Id}
            cachePolicy='memory-disk'
            transition={0}
            style={FULL_IMAGE_STYLE}
            contentFit='cover'
          />
        ) : (
          <Feather
            name={isEpisode ? "tv" : "film"}
            size={16}
            color={NeonBoard.low}
          />
        )}
      </View>
      <View style={{ flex: 1, marginLeft: 12, marginRight: 8 }}>
        <Text variant='rowTitle' numberOfLines={1} style={{ fontSize: 16 }}>
          {item.Name}
        </Text>
        <View
          style={{ flexDirection: "row", alignItems: "center", marginTop: 3 }}
        >
          <Text variant='meta' muted numberOfLines={1}>
            {[
              isEpisode
                ? `${formatEpisodeNumber(item, { includeSeason: true, fallback: "0" })}`
                : item.ProductionYear,
              item.RunTimeTicks
                ? runtimeTicksToMinutes(item.RunTimeTicks)
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            {" · "}
          </Text>
          {sizeBytes !== undefined ? (
            <Text variant='meta' muted>
              {sizeBytes.bytesToReadable()}
            </Text>
          ) : (
            <DownloadSize items={sizeItems!} />
          )}
        </View>
      </View>
      <Feather name='download' size={18} color={NeonBoard.green} />
      <Feather
        name='chevron-right'
        size={18}
        color={NeonBoard.low}
        style={{ marginLeft: 12 }}
      />
    </TouchableItemRouter>
  );
});
