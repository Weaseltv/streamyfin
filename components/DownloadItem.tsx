import {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  BottomSheetModal,
  BottomSheetView,
} from "@gorhom/bottom-sheet";
import type {
  BaseItemDto,
  MediaSourceInfo,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getUserLibraryApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery } from "@tanstack/react-query";
import { type Href } from "expo-router";
import { t } from "i18next";
import { useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Switch, View, type ViewProps } from "react-native";
import { toast } from "sonner-native";
import { HEADER_ICON_SIZE } from "@/components/common/HeaderButton";
import { HeaderIcon } from "@/components/common/HeaderIcon";
import { ActionCell } from "@/components/item/ActionCell";
import { Colors, NeonBoard } from "@/constants/Colors";
import useRouter from "@/hooks/useAppRouter";
import useDefaultPlaySettings from "@/hooks/useDefaultPlaySettings";
import { downloadedIdsAtom } from "@/hooks/useDownloadedItem";
import {
  processesAtom,
  useDownloadActions,
} from "@/providers/DownloadProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useSettings } from "@/utils/atoms/settings";
import { changedFields } from "@/utils/changedFields";
import { getDefaultPlaySettings } from "@/utils/jellyfin/getDefaultPlaySettings";
import { getDownloadUrl } from "@/utils/jellyfin/media/getDownloadUrl";
import { writeInfoLog } from "@/utils/log";
import { AudioTrackSelector } from "./AudioTrackSelector";
import { type Bitrate, BitrateSelector } from "./BitrateSelector";
import { Button } from "./Button";
import { Text } from "./common/Text";
import { Loader } from "./Loader";
import { MediaSourceSelector } from "./MediaSourceSelector";
import ProgressCircle from "./ProgressCircle";
import { SquareButton } from "./SquareButton";
import { SubtitleTrackSelector } from "./SubtitleTrackSelector";

/**
 * The progress ring is drawn well under `HEADER_ICON_SIZE`. A stroked circle
 * fills its box edge to edge where a glyph's strokes leave gaps, so at an equal
 * size the ring reads heavier than the icons beside it.
 *
 * Diameter and stroke are separate knobs: shrinking the circle alone leaves a
 * chunkier-looking ring, and thinning the stroke alone does not make it smaller.
 * The stroke is an absolute width rather than a share of the diameter, so
 * resizing the ring does not change its weight.
 *
 * Keep the diameter a whole point. The library draws the stroke tangent to the
 * SVG's edge — `radius` is `size / 2 - width / 2`, so the outer edge lands
 * exactly on the boundary with no slack — and a fractional size rounds to
 * device pixels unevenly, shaving that edge into a visible cutoff.
 */
const PROGRESS_RING_SCALE = 0.79;
const PROGRESS_RING_SIZE = Math.round(HEADER_ICON_SIZE * PROGRESS_RING_SCALE);
const PROGRESS_RING_WIDTH = 2.5;

export type SelectedOptions = {
  bitrate: Bitrate;
  mediaSource: MediaSourceInfo | undefined;
  audioIndex: number | undefined;
  subtitleIndex: number;
};

interface DownloadProps extends ViewProps {
  items: BaseItemDto[];
  /** `active` is true while any of `items` is downloading or queued. */
  MissingDownloadIconComponent: (state: {
    active: boolean;
  }) => React.ReactElement;
  DownloadedIconComponent: () => React.ReactElement;
  title?: string;
  subtitle?: string;
  size?: "default" | "large";
  /** Render as an action-strip cell with this label instead of a square button. */
  label?: string;
  /** Hairline on the left of the cell. */
  divider?: boolean;
  /** Used by a lazy single-row host; ordinary buttons keep their existing behavior. */
  openOnMount?: boolean;
  onClose?: () => void;
}

type ItemProcessSummary = {
  activeCount: number;
  progress: number;
};

const sameProcessSummary = (a: ItemProcessSummary, b: ItemProcessSummary) =>
  a.activeCount === b.activeCount && a.progress === b.progress;

/**
 * Lazy options sheet mounted ONLY when the viewer taps Download (or
 * `openOnMount` opens it). Keeps title & series page mounts free of
 * `<BottomSheetModal>`, `useDefaultPlaySettings`, `useSettings`, and
 * `useQuery("download-options-item")` overhead.
 */
const DownloadOptionsSheet: React.FC<{
  items: BaseItemDto[];
  title: string;
  subtitle: string;
  onDismiss: () => void;
}> = ({ items, title, subtitle, onDismiss }) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { settings } = useSettings();
  const { startBackgroundDownload } = useDownloadActions();
  const downloadedIds = useAtomValue(downloadedIdsAtom);
  const [downloadUnwatchedOnly, setDownloadUnwatchedOnly] = useState(false);

  // Episode lists deliberately omit MediaSources (they are several MB for a
  // long show and only this sheet reads them). For a single item without
  // them, fetch the full DTO when the options sheet opens.
  const singleItemId = items.length === 1 ? items[0]?.Id : undefined;
  const needsResolution = !!singleItemId && !items[0]?.MediaSources;
  const { data: resolvedSingle } = useQuery({
    queryKey: ["download-options-item", singleItemId, user?.Id],
    queryFn: async () =>
      (
        await getUserLibraryApi(api!).getItem({
          itemId: singleItemId!,
          userId: user!.Id!,
        })
      ).data,
    enabled: needsResolution && !!api && !!user?.Id,
    staleTime: 5 * 60 * 1000,
  });

  const resolvedItems = useMemo(
    () => (needsResolution && resolvedSingle ? [resolvedSingle] : items),
    [items, needsResolution, resolvedSingle],
  );
  const resolvingSingle = needsResolution && !resolvedSingle;

  const {
    defaultAudioIndex,
    defaultBitrate,
    defaultMediaSource,
    defaultSubtitleIndex,
  } = useDefaultPlaySettings(resolvedItems[0], settings);

  const defaults = useMemo<SelectedOptions>(
    () => ({
      bitrate: defaultBitrate,
      mediaSource: defaultMediaSource ?? undefined,
      subtitleIndex: defaultSubtitleIndex ?? -1,
      audioIndex: defaultAudioIndex,
    }),
    [
      defaultBitrate,
      defaultMediaSource,
      defaultSubtitleIndex,
      defaultAudioIndex,
    ],
  );
  // Only what the viewer changed. The defaults can still be filling in (the
  // media source of an episode is read when the sheet opens), and a full copy
  // taken at the first change would keep the empty ones.
  const [overrideOptions, setOverrideOptions] = useState<
    Partial<SelectedOptions>
  >({});
  const selectedOptions = useMemo<SelectedOptions>(
    () => ({ ...defaults, ...overrideOptions }),
    [defaults, overrideOptions],
  );
  const setSelectedOptions = useCallback(
    (
      updater: (
        prev: SelectedOptions | undefined,
      ) => SelectedOptions | undefined,
    ) => {
      setOverrideOptions((prev) => {
        const current: SelectedOptions = { ...defaults, ...prev };
        return { ...prev, ...changedFields(current, updater(current)) };
      });
    },
    [defaults],
  );

  const userCanDownload = user?.Policy?.EnableContentDownloading;
  const bottomSheetModalRef = useRef<BottomSheetModal>(null);

  useEffect(() => {
    bottomSheetModalRef.current?.present();
  }, []);

  const closeModal = useCallback(() => {
    bottomSheetModalRef.current?.dismiss();
  }, []);

  // O(N) Set lookup instead of O(N * M) downloadedFiles.some(...)
  const itemsNotDownloaded = useMemo(
    () => resolvedItems.filter((i) => !i.Id || !downloadedIds.has(i.Id)),
    [resolvedItems, downloadedIds],
  );

  const itemsToDownload = useMemo(() => {
    if (downloadUnwatchedOnly) {
      return itemsNotDownloaded.filter((item) => !item.UserData?.Played);
    }
    return itemsNotDownloaded;
  }, [itemsNotDownloaded, downloadUnwatchedOnly]);

  const initiateDownload = useCallback(
    async (...downloads: BaseItemDto[]) => {
      if (!api || !user?.Id) throw new Error("download_parameters_missing");
      const results = await Promise.allSettled(
        downloads.map((original) => {
          // startBackgroundDownload reserves synchronously and inserts Preparing
          // before this resolver can await metadata or PlaybackInfo.
          return startBackgroundDownload(
            async (stage) => {
              let item = original;
              if (!item.Chapters && item.Id) {
                try {
                  item = (
                    await getUserLibraryApi(api).getItem(
                      { itemId: item.Id, userId: user.Id! },
                      { signal: stage.signal },
                    )
                  ).data;
                } catch {
                  stage.assertActive();
                }
              }
              stage.assertActive();
              const choices =
                itemsNotDownloaded.length > 1
                  ? getDefaultPlaySettings(item, settings!)
                  : {
                      mediaSource: selectedOptions?.mediaSource,
                      audioIndex: selectedOptions?.audioIndex,
                      subtitleIndex: selectedOptions?.subtitleIndex,
                    };
              if (!choices.mediaSource?.Id)
                throw new Error("download_source_missing");
              const details = await getDownloadUrl({
                api,
                item,
                userId: user.Id!,
                mediaSource: choices.mediaSource,
                audioStreamIndex: choices.audioIndex ?? -1,
                subtitleStreamIndex: choices.subtitleIndex ?? -1,
                maxBitrate: selectedOptions?.bitrate || defaultBitrate,
                deviceId: api.deviceInfo.id,
                audioMode: settings?.audioTranscodeMode,
                signal: stage.signal,
              });
              stage.assertActive();
              if (!details?.url || !details.mediaSource)
                throw new Error("download_stream_unavailable");
              writeInfoLog("Download preparation", {
                stage: "resolution_complete",
                result: details.mediaSource.TranscodingUrl
                  ? "transcode"
                  : "direct",
              });
              return {
                url: details.url,
                item,
                mediaSource: details.mediaSource,
                audioStreamIndex: choices.audioIndex,
                subtitleStreamIndex: choices.subtitleIndex ?? -1,
              };
            },
            original,
            downloads.length > 1
              ? original.MediaSources?.[0]
              : selectedOptions?.mediaSource,
            selectedOptions?.bitrate || defaultBitrate,
          );
        }),
      );
      if (results.some((result) => result.status === "rejected"))
        toast.error(t("home.downloads.toasts.failed_to_start_download"));
    },
    [
      api,
      user?.Id,
      itemsNotDownloaded.length,
      selectedOptions,
      settings,
      defaultBitrate,
      startBackgroundDownload,
    ],
  );

  const acceptDownloadOptions = useCallback(async () => {
    if (userCanDownload === true) {
      if (itemsToDownload.some((i) => !i.Id)) {
        toast.error(t("home.downloads.toasts.failed_to_start_download"));
        return;
      }

      closeModal();

      // Begin synchronously before dismiss can unmount this sheet. Every
      // asynchronous rejection is observed; one failed batch item leaves the rest usable.
      try {
        await initiateDownload(...itemsToDownload);
      } catch {
        toast.error(t("home.downloads.toasts.failed_to_start_download"));
      }
    } else {
      toast.error(
        t("home.downloads.toasts.you_are_not_allowed_to_download_files"),
      );
    }
  }, [closeModal, initiateDownload, itemsToDownload, userCanDownload]);

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
      />
    ),
    [],
  );

  return (
    <BottomSheetModal
      ref={bottomSheetModalRef}
      enableDynamicSizing
      handleIndicatorStyle={{
        backgroundColor: "white",
      }}
      backgroundStyle={{
        backgroundColor: Colors.surface,
      }}
      onDismiss={onDismiss}
      backdropComponent={renderBackdrop}
      enablePanDownToClose
      enableDismissOnClose
      android_keyboardInputMode='adjustResize'
      keyboardBehavior='interactive'
      keyboardBlurBehavior='restore'
    >
      <BottomSheetView>
        <View className='flex flex-col space-y-4 px-4 pb-8 pt-2'>
          <View>
            <Text className='font-bold text-2xl text-neutral-100'>{title}</Text>
            <Text className='text-neutral-300'>
              {subtitle ||
                t("item_card.download.download_x_item", {
                  item_count: itemsToDownload.length,
                })}
            </Text>
          </View>
          <View className='flex flex-col space-y-2 w-full'>
            <View className='items-start'>
              <BitrateSelector
                inverted
                onChange={(val) =>
                  setSelectedOptions(
                    (prev) => prev && { ...prev, bitrate: val },
                  )
                }
                selected={selectedOptions?.bitrate}
              />
            </View>
            {itemsNotDownloaded.length > 1 && (
              <View className='flex flex-row items-center justify-between w-full py-2'>
                <Text>{t("item_card.download.download_unwatched_only")}</Text>
                <Switch
                  onValueChange={setDownloadUnwatchedOnly}
                  value={downloadUnwatchedOnly}
                />
              </View>
            )}
            {itemsNotDownloaded.length === 1 && resolvingSingle && (
              <View className='items-center py-4'>
                <Loader />
              </View>
            )}
            {itemsNotDownloaded.length === 1 && !resolvingSingle && (
              <View>
                <View className='items-start'>
                  <MediaSourceSelector
                    item={resolvedItems[0]}
                    onChange={(val) =>
                      setSelectedOptions(
                        (prev) =>
                          prev && {
                            ...prev,
                            mediaSource: val,
                          },
                      )
                    }
                    selected={selectedOptions?.mediaSource}
                  />
                </View>
                {selectedOptions?.mediaSource && (
                  <View className='flex flex-col space-y-2 items-start'>
                    <AudioTrackSelector
                      source={selectedOptions.mediaSource}
                      onChange={(val) => {
                        setSelectedOptions(
                          (prev) =>
                            prev && {
                              ...prev,
                              audioIndex: val,
                            },
                        );
                      }}
                      selected={selectedOptions.audioIndex}
                    />
                    <SubtitleTrackSelector
                      source={selectedOptions.mediaSource}
                      onChange={(val) => {
                        setSelectedOptions(
                          (prev) =>
                            prev && {
                              ...prev,
                              subtitleIndex: val,
                            },
                        );
                      }}
                      selected={selectedOptions.subtitleIndex}
                    />
                  </View>
                )}
              </View>
            )}
          </View>

          <Button
            onPress={acceptDownloadOptions}
            color='primary'
            disabled={itemsNotDownloaded.length === 1 && resolvingSingle}
          >
            {t("item_card.download.download_button")}
          </Button>
        </View>
      </BottomSheetView>
    </BottomSheetModal>
  );
};

export const DownloadItems: React.FC<DownloadProps> = ({
  items,
  MissingDownloadIconComponent,
  DownloadedIconComponent,
  title = "Download",
  subtitle = "",
  size = "default",
  label,
  divider,
  openOnMount = false,
  onClose,
  ...props
}) => {
  const router = useRouter();
  const downloadedIds = useAtomValue(downloadedIdsAtom);
  const [sheetOpen, setSheetOpen] = useState(false);

  const itemIdSet = useMemo(() => {
    const ids = new Set<string>();
    for (const item of items) {
      if (item.Id) ids.add(item.Id);
    }
    return ids;
  }, [items]);

  // Scoped Jotai selector: unrelated background download progress ticks never
  // re-render this button.
  const processSummaryAtom = useMemo(
    () =>
      selectAtom(
        processesAtom,
        (processes): ItemProcessSummary => {
          let activeCount = 0;
          let progressSum = 0;
          for (const p of processes) {
            const id = p?.item?.Id;
            if (
              id &&
              p.status !== "error" &&
              p.status !== "completed" &&
              itemIdSet.has(id)
            ) {
              activeCount += 1;
              progressSum += p.progress || 0;
            }
          }
          if (activeCount === 0) return { activeCount: 0, progress: 0 };
          const progress =
            itemIdSet.size === 1
              ? Math.round(progressSum)
              : Math.round(progressSum / activeCount);
          return { activeCount, progress };
        },
        sameProcessSummary,
      ),
    [itemIdSet],
  );
  const { activeCount, progress } = useAtomValue(processSummaryAtom);

  const allItemsDownloaded = useMemo(() => {
    if (items.length === 0) return false;
    for (const item of items) {
      if (!item.Id || !downloadedIds.has(item.Id)) return false;
    }
    return true;
  }, [items, downloadedIds]);

  const navigateToDownloads = useCallback(
    () => router.push("/downloads"),
    [router],
  );

  const onDownloadedPress = useCallback(() => {
    const firstItem = items?.[0];
    router.push(
      firstItem?.Type !== "Episode"
        ? "/downloads"
        : ({
            pathname: "/series/[id]",
            params: {
              id: firstItem.SeriesId!,
              seasonIndex: firstItem.ParentIndexNumber?.toString(),
              offline: "true",
            },
          } as Href),
    );
  }, [items, router]);

  const handleSheetDismiss = useCallback(() => {
    setSheetOpen(false);
    onClose?.();
  }, [onClose]);

  const onButtonPress = useCallback(() => {
    if (activeCount > 0) {
      navigateToDownloads();
      onClose?.();
    } else if (allItemsDownloaded) {
      onDownloadedPress();
      onClose?.();
    } else {
      setSheetOpen(true);
    }
  }, [
    activeCount,
    allItemsDownloaded,
    navigateToDownloads,
    onDownloadedPress,
    onClose,
  ]);

  const opened = useRef(false);
  useEffect(() => {
    if (openOnMount && !opened.current) {
      opened.current = true;
      onButtonPress();
    }
  }, [openOnMount, onButtonPress]);

  const renderButtonContent = () => {
    // For single item downloads, show progress if item is being processed.
    // For multi-item downloads (season/series), show progress only if 2+ items are in progress.
    const shouldShowProgress =
      items.length === 1 ? activeCount > 0 : activeCount > 1;

    if (shouldShowProgress) {
      return progress === 0 ? (
        <Loader />
      ) : (
        <View className='-rotate-45'>
          <ProgressCircle
            size={PROGRESS_RING_SIZE}
            fill={progress}
            width={PROGRESS_RING_WIDTH}
            tintColor={NeonBoard.green}
            backgroundColor={NeonBoard.line2}
          />
        </View>
      );
    }

    if (allItemsDownloaded) {
      return <DownloadedIconComponent />;
    }

    return <MissingDownloadIconComponent active={activeCount > 0} />;
  };

  return (
    <View {...props} style={[label ? { flex: 1 } : null, props.style]}>
      {openOnMount ? null : label ? (
        <ActionCell
          icon={renderButtonContent()}
          label={label}
          onPress={onButtonPress}
          active={allItemsDownloaded}
          accent={NeonBoard.green}
          divider={divider}
        />
      ) : (
        <SquareButton size={size} onPress={onButtonPress}>
          {renderButtonContent()}
        </SquareButton>
      )}
      {sheetOpen ? (
        <DownloadOptionsSheet
          items={items}
          title={title}
          subtitle={subtitle}
          onDismiss={handleSheetDismiss}
        />
      ) : null}
    </View>
  );
};

export const DownloadSingleItem: React.FC<{
  size?: "default" | "large";
  item: BaseItemDto;
  label?: string;
  divider?: boolean;
  openOnMount?: boolean;
  onClose?: () => void;
}> = ({ item, size = "default", label, divider, openOnMount, onClose }) => {
  const items = useMemo(() => [item], [item]);
  const iconSize = label ? 20 : undefined;
  const MissingIcon = useCallback(
    () => <HeaderIcon name='downloads' size={iconSize} />,
    [iconSize],
  );
  const DownloadedIcon = useCallback(
    () => (
      <HeaderIcon
        name='downloaded'
        tintColor={NeonBoard.green}
        size={iconSize}
      />
    ),
    [iconSize],
  );

  if (Platform.isTV) return null;

  return (
    <DownloadItems
      size={size}
      openOnMount={openOnMount}
      onClose={onClose}
      title={
        item.Type === "Episode"
          ? t("item_card.download.download_episode")
          : t("item_card.download.download_movie")
      }
      subtitle={item.Name!}
      items={items}
      MissingDownloadIconComponent={MissingIcon}
      DownloadedIconComponent={DownloadedIcon}
      label={label}
      divider={divider}
    />
  );
};
