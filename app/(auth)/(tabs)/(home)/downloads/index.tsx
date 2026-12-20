import { Feather } from "@expo/vector-icons";
import {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  BottomSheetModal,
  BottomSheetView,
} from "@gorhom/bottom-sheet";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList } from "@shopify/flash-list";
import { useAtomValue, useStore } from "jotai";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, ScrollView, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { toast } from "sonner-native";
import { Button } from "@/components/Button";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHead } from "@/components/common/PageHead";
import { SectionHeader } from "@/components/common/SectionHeader";
import { Text } from "@/components/common/Text";
import { getItemNavigation } from "@/components/common/TouchableItemRouter";
import ActiveDownloads from "@/components/downloads/ActiveDownloads";
import { MovieCard } from "@/components/downloads/MovieCard";
import { SeriesHeader, sortEpisodes } from "@/components/downloads/SeriesCard";
import { NeonBoard } from "@/constants/Colors";
import { glowRule, Scrims, Sizes } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { useConfirmDelete } from "@/hooks/useConfirmDelete";
import {
  hasProcessesAtom,
  useCompletedDownloads,
  useDownloadActions,
} from "@/providers/DownloadProvider";
import type { DownloadedItem } from "@/providers/Downloads/types";
import { userAtom } from "@/providers/JellyfinProvider";
import { OfflineModeProvider } from "@/providers/OfflineModeProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { countEpisodes } from "@/utils/episodes";
import { writeToLog } from "@/utils/log";
import { markNavTap, useNavTimingStage } from "@/utils/navTiming";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";

const renderManageBackdrop = (props: BottomSheetBackdropProps) => (
  <BottomSheetBackdrop
    {...props}
    disappearsOnIndex={-1}
    appearsOnIndex={0}
    opacity={1}
    style={[props.style, { backgroundColor: Scrims.modal }]}
  />
);

const ManageDownloadsSheet: React.FC<{
  hasOtherMedia: boolean;
  onDeleteMovies: () => void;
  onDeleteShows: () => void;
  onDeleteOtherMedia: () => void;
  onDeleteAll: () => void;
  onDismiss: () => void;
}> = ({
  hasOtherMedia,
  onDeleteMovies,
  onDeleteShows,
  onDeleteOtherMedia,
  onDeleteAll,
  onDismiss,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const confirmDelete = useConfirmDelete();
  const bottomSheetModalRef = useRef<BottomSheetModal>(null);

  useEffect(() => {
    bottomSheetModalRef.current?.present();
  }, []);

  // Bulk deletes wipe every matching download, so always ask first. The
  // sheet closes so the confirm dialog is the only thing on screen.
  const confirmBulkDelete = (title: string, onConfirm: () => void) => () => {
    bottomSheetModalRef.current?.dismiss();
    confirmDelete({ title, onConfirm });
  };

  return (
    <BottomSheetModal
      ref={bottomSheetModalRef}
      enableDynamicSizing
      handleIndicatorStyle={{ backgroundColor: "transparent" }}
      backgroundStyle={{
        backgroundColor: NeonBoard.card,
        borderRadius: 0,
        borderTopWidth: 1,
        borderTopColor: NeonBoard.line2,
      }}
      backdropComponent={renderManageBackdrop}
      onDismiss={onDismiss}
    >
      <BottomSheetView style={{ paddingBottom: insets.bottom + 16 }}>
        {/* Head: red tally, eyebrow + title, close, 2pt rule */}
        <View
          style={{
            paddingLeft: Sizes.rowLead,
            paddingRight: Sizes.gutter,
            paddingTop: 14,
            paddingBottom: 10,
          }}
        >
          <View
            style={[
              {
                position: "absolute",
                left: 0,
                top: 14,
                bottom: 10,
                width: Sizes.tally,
                backgroundColor: NeonBoard.red,
              },
              glowRule(NeonBoard.red),
            ]}
          />
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-end",
              justifyContent: "space-between",
            }}
          >
            <View style={{ flexShrink: 1 }}>
              <Text variant='eyebrow' accent={NeonBoard.red} numberOfLines={1}>
                {t("home.downloads.downloads_title")}
              </Text>
              <Text
                variant='pageTitle'
                numberOfLines={1}
                style={{ marginTop: 2 }}
              >
                {t("home.downloads.manage_title")}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => bottomSheetModalRef.current?.dismiss()}
              accessibilityRole='button'
              accessibilityLabel={t("common.close")}
              hitSlop={8}
              style={{ paddingLeft: 12 }}
            >
              <Feather name='x' size={22} color={NeonBoard.mid} />
            </TouchableOpacity>
          </View>
        </View>
        <View
          style={[
            { height: 2, backgroundColor: NeonBoard.red },
            glowRule(NeonBoard.red),
          ]}
        />
        <View
          style={{
            paddingHorizontal: Sizes.gutter,
            paddingTop: 16,
            gap: 10,
          }}
        >
          <Button
            variant='border'
            color='white'
            onPress={confirmBulkDelete(
              t("home.downloads.delete_all_movies_button"),
              onDeleteMovies,
            )}
          >
            {t("home.downloads.delete_all_movies_button")}
          </Button>
          <Button
            variant='border'
            color='white'
            onPress={confirmBulkDelete(
              t("home.downloads.delete_all_series_button"),
              onDeleteShows,
            )}
          >
            {t("home.downloads.delete_all_series_button")}
          </Button>
          {hasOtherMedia && (
            <Button
              variant='border'
              color='white'
              onPress={confirmBulkDelete(
                t("home.downloads.delete_all_other_media_button"),
                onDeleteOtherMedia,
              )}
            >
              {t("home.downloads.delete_all_other_media_button")}
            </Button>
          )}
          <Button
            color='red'
            onPress={confirmBulkDelete(
              t("home.downloads.delete_all_button"),
              onDeleteAll,
            )}
          >
            {t("home.downloads.delete_all_button")}
          </Button>
        </View>
      </BottomSheetView>
    </BottomSheetModal>
  );
};

export default function DownloadsPage() {
  useSetPageAccent(NeonBoard.volt);
  const { t } = useTranslation();
  const downloadedFiles = useCompletedDownloads();
  const { deleteFile, deleteItems, deleteFileByType, deleteAllFiles } =
    useDownloadActions();
  const confirmDelete = useConfirmDelete();
  const store = useStore();
  const hasProcesses = useAtomValue(hasProcessesAtom);
  const router = useRouter();

  const [showMigration, setShowMigration] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);

  const insets = useSafeAreaInsets();

  const migration_20241124 = () => {
    Alert.alert(
      t("home.downloads.new_app_version_requires_re_download"),
      t("home.downloads.new_app_version_requires_re_download_description"),
      [
        {
          text: t("home.downloads.back"),
          style: "cancel",
          onPress: () => {
            setShowMigration(false);
            router.back();
          },
        },
        {
          text: t("home.downloads.delete"),
          style: "destructive",
          onPress: async () => {
            await deleteAllFiles();
            setShowMigration(false);
          },
        },
      ],
    );
  };

  useNavTimingStage(
    "downloads",
    "page",
    "content",
    downloadedFiles !== undefined,
  );
  useNavTimingStage("downloads", "page", "full", downloadedFiles !== undefined);

  // Single pass over completed downloads: partition into movies / series /
  // other, accumulate total on-disk bytes for the header tally, and attach
  // per-item `sizeBytes` to each row so MovieCard skips redundant lookups.
  const { rows, otherMedia, totalBytes, needsMigration } = useMemo(() => {
    const empty = {
      rows: [] as DownloadRow[],
      otherMedia: [] as DownloadedItem[],
      totalBytes: 0,
      needsMigration: false,
    };
    if (!downloadedFiles?.length) return empty;

    try {
      const movies: { item: BaseItemDto; sizeBytes: number }[] = [];
      const seriesMap = new Map<
        string,
        { items: BaseItemDto[]; sizes: Map<BaseItemDto, number> }
      >();
      const other: DownloadedItem[] = [];
      const otherSizes: number[] = [];
      let total = 0;

      for (const f of downloadedFiles) {
        const sizeBytes = (f.videoFileSize || 0) + (f.trickPlayData?.size || 0);
        total += sizeBytes;
        const type = f.item.Type;
        if (type === "Movie") {
          movies.push({ item: f.item, sizeBytes });
        } else if (type === "Episode") {
          const seriesName = f.item.SeriesName!;
          let group = seriesMap.get(seriesName);
          if (!group) {
            group = { items: [], sizes: new Map() };
            seriesMap.set(seriesName, group);
          }
          group.items.push(f.item);
          group.sizes.set(f.item, sizeBytes);
        } else {
          other.push(f);
          otherSizes.push(sizeBytes);
        }
      }

      const out: DownloadRow[] = [];
      if (movies.length > 0) {
        out.push({
          kind: "heading",
          key: "h-movies",
          section: "movies",
          count: movies.length,
        });
        for (const m of movies) {
          out.push({
            kind: "item",
            key: `m-${m.item.Id}`,
            item: m.item,
            sizeBytes: m.sizeBytes,
          });
        }
      }
      for (const group of seriesMap.values()) {
        const seriesKey =
          group.items[0].SeriesId ?? group.items[0].SeriesName ?? "";
        out.push({ kind: "series", key: `s-${seriesKey}`, items: group.items });
        for (const ep of sortEpisodes(group.items)) {
          out.push({
            kind: "episode",
            key: `e-${ep.Id}`,
            item: ep,
            sizeBytes: group.sizes.get(ep) ?? 0,
          });
        }
      }
      if (other.length > 0) {
        out.push({
          kind: "heading",
          key: "h-other",
          section: "other",
          count: other.length,
        });
        for (let i = 0; i < other.length; i++) {
          const o = other[i];
          out.push({
            kind: "item",
            key: `o-${o.item.Id}`,
            item: o.item,
            sizeBytes: otherSizes[i],
          });
        }
      }

      return {
        rows: out,
        otherMedia: other,
        totalBytes: total,
        needsMigration: false,
      };
    } catch {
      return { ...empty, needsMigration: true };
    }
  }, [downloadedFiles]);

  useEffect(() => {
    if (needsMigration) setShowMigration(true);
  }, [needsMigration]);

  useEffect(() => {
    if (showMigration) {
      migration_20241124();
    }
  }, [showMigration]);

  const deleteMovies = useCallback(
    () =>
      deleteFileByType("Movie")
        .then(() =>
          toast.success(
            t("home.downloads.toasts.deleted_all_movies_successfully"),
          ),
        )
        .catch((reason) => {
          writeToLog("ERROR", reason);
          toast.error(t("home.downloads.toasts.failed_to_delete_all_movies"));
        }),
    [deleteFileByType, t],
  );
  const deleteShows = useCallback(
    () =>
      deleteFileByType("Episode")
        .then(() =>
          toast.success(
            t("home.downloads.toasts.deleted_all_series_successfully"),
          ),
        )
        .catch((reason) => {
          writeToLog("ERROR", reason);
          toast.error(t("home.downloads.toasts.failed_to_delete_all_series"));
        }),
    [deleteFileByType, t],
  );
  const deleteOtherMedia = useCallback(
    () =>
      Promise.all(
        otherMedia
          .filter((item) => item.item.Type)
          .map((item) =>
            deleteFileByType(item.item.Type!)
              .then(() =>
                toast.success(
                  t("home.downloads.toasts.deleted_media_successfully", {
                    type: item.item.Type,
                  }),
                ),
              )
              .catch((reason) => {
                writeToLog("ERROR", reason);
                toast.error(
                  t("home.downloads.toasts.failed_to_delete_media", {
                    type: item.item.Type,
                  }),
                );
              }),
          ),
      ),
    [deleteFileByType, otherMedia, t],
  );

  const deleteAllMedia = useCallback(
    async () =>
      await Promise.all([deleteMovies(), deleteShows(), deleteOtherMedia()]),
    [deleteMovies, deleteShows, deleteOtherMedia],
  );

  const hasDownloads = (downloadedFiles?.length ?? 0) > 0;

  const openManageSheet = useCallback(() => {
    setManageOpen(true);
  }, []);

  const closeManageSheet = useCallback(() => {
    setManageOpen(false);
  }, []);

  const handleItemPress = useCallback(
    (item: BaseItemDto) => {
      const navigation = getItemNavigation(item, "(home)");
      markNavTap(navigation);
      if ("params" in navigation) {
        router.push({
          ...navigation,
          params: { ...navigation.params, offline: "true" },
        } as any);
      } else {
        router.push(navigation as any);
      }
    },
    [router],
  );

  const handleItemLongPress = useCallback(
    (item: BaseItemDto) => {
      if (isPhoneKid(store.get(userAtom))) return;
      confirmDelete({
        title: item.Name ?? undefined,
        onConfirm: () => {
          if (item.Id) {
            void deleteFile(item.Id);
          }
        },
      });
    },
    [confirmDelete, deleteFile, store],
  );

  const handleSeriesPress = useCallback(
    (items: BaseItemDto[]) => {
      const seriesId = items[0]?.SeriesId;
      if (!seriesId) return;
      const navigation = {
        pathname: "/series/[id]" as const,
        params: { id: seriesId, offline: "true" },
      };
      markNavTap(navigation);
      router.push(navigation as any);
    },
    [router],
  );

  const handleSeriesLongPress = useCallback(
    (items: BaseItemDto[]) => {
      if (isPhoneKid(store.get(userAtom))) return;
      confirmDelete({
        title: items[0]?.SeriesName ?? undefined,
        message: t("player.episode_count", { count: countEpisodes(items) }),
        onConfirm: () => {
          void deleteItems(
            items
              .map((item) => item.Id)
              .filter((id): id is string => id !== undefined),
          );
        },
      });
    },
    [confirmDelete, deleteItems, store, t],
  );

  const renderRow = useCallback(
    ({ item: row }: { item: DownloadRow }) => {
      switch (row.kind) {
        case "heading":
          return (
            <SectionHeader
              title={t(
                row.section === "movies"
                  ? "home.downloads.movies"
                  : "home.downloads.other_media",
              )}
              accent={
                row.section === "movies" ? NeonBoard.movie : NeonBoard.volt
              }
              count={row.count}
              className='px-4'
              bleedRule
            />
          );
        case "item":
          return (
            <MovieCard
              item={row.item}
              sizeBytes={row.sizeBytes}
              onPress={handleItemPress}
              onLongPress={handleItemLongPress}
            />
          );
        case "series":
          return (
            <SeriesHeader
              items={row.items}
              onPress={handleSeriesPress}
              onLongPress={handleSeriesLongPress}
            />
          );
        case "episode":
          return (
            <MovieCard
              item={row.item}
              sizeBytes={row.sizeBytes}
              onPress={handleItemPress}
              onLongPress={handleItemLongPress}
            />
          );
      }
    },
    [
      t,
      handleItemPress,
      handleItemLongPress,
      handleSeriesPress,
      handleSeriesLongPress,
    ],
  );

  const listHeaderComponent = useMemo(
    () => (
      <>
        <PageHead
          eyebrow={`${t("tabs.home")} · ${t("home.downloads.offline_library")}`}
          title={t("home.downloads.downloads_title")}
          accent={NeonBoard.volt}
          right={
            hasDownloads ? (
              <TouchableOpacity
                onPress={openManageSheet}
                accessibilityRole='button'
                accessibilityLabel={t("home.downloads.manage_title")}
                hitSlop={8}
                style={{ paddingLeft: 12 }}
              >
                <Text variant='tally' accent={NeonBoard.volt}>
                  {totalBytes.bytesToReadable()}
                </Text>
              </TouchableOpacity>
            ) : null
          }
          style={{ marginBottom: 4 }}
          bleedRule
        />

        <ActiveDownloads />
      </>
    ),
    [t, hasDownloads, openManageSheet, totalBytes],
  );

  const listEmptyComponent = useMemo(
    () =>
      !hasDownloads && !hasProcesses ? (
        <EmptyState
          icon='download'
          accent={NeonBoard.volt}
          title={t("home.downloads.no_downloaded_items")}
          detail={t("home.downloads.no_downloaded_items_detail")}
        />
      ) : null,
    [hasDownloads, hasProcesses, t],
  );

  const listContentContainerStyle = useMemo(
    () => ({
      paddingBottom: 32,
      paddingLeft: insets.left,
      paddingRight: insets.right,
    }),
    [insets.left, insets.right],
  );

  return (
    <OfflineModeProvider isOffline={true}>
      <View style={{ flex: 1, backgroundColor: NeonBoard.stage }}>
        {rows.length === 0 ? (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentInsetAdjustmentBehavior='automatic'
            contentContainerStyle={listContentContainerStyle}
          >
            {listHeaderComponent}
            {listEmptyComponent}
          </ScrollView>
        ) : (
          <FlashList
            data={rows}
            keyExtractor={rowKey}
            getItemType={rowType}
            renderItem={renderRow}
            showsVerticalScrollIndicator={false}
            contentInsetAdjustmentBehavior='automatic'
            contentContainerStyle={listContentContainerStyle}
            ListHeaderComponent={listHeaderComponent}
          />
        )}
      </View>
      {manageOpen && (
        <ManageDownloadsSheet
          hasOtherMedia={otherMedia.length > 0}
          onDeleteMovies={deleteMovies}
          onDeleteShows={deleteShows}
          onDeleteOtherMedia={deleteOtherMedia}
          onDeleteAll={deleteAllMedia}
          onDismiss={closeManageSheet}
        />
      )}
    </OfflineModeProvider>
  );
}

type DownloadRow =
  | { kind: "heading"; key: string; section: "movies" | "other"; count: number }
  | { kind: "item"; key: string; item: BaseItemDto; sizeBytes: number }
  | { kind: "series"; key: string; items: BaseItemDto[] }
  | { kind: "episode"; key: string; item: BaseItemDto; sizeBytes: number };

const rowKey = (row: DownloadRow) => row.key;
const rowType = (row: DownloadRow) => row.kind;
