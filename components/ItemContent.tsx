import { Feather } from "@expo/vector-icons";
import type {
  BaseItemDto,
  MediaSourceInfo,
} from "@jellyfin/sdk/lib/generated-client/models";
import { useAtomValue } from "jotai";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Linking,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type Bitrate } from "@/components/BitrateSelector";
import { HeaderButtonGroup } from "@/components/common/HeaderButton";
import { ItemImage } from "@/components/common/ItemImage";
import { Image } from "@/components/common/ServerImage";
import { DownloadSingleItem } from "@/components/DownloadItem";
import { ActionCell, ActionStrip } from "@/components/item/ActionCell";
import { ItemPeopleSections } from "@/components/item/ItemPeopleSections";
import { OptionRows } from "@/components/item/OptionRows";
import {
  ItemControlsPending,
  TitleDetailsFailed,
} from "@/components/item/TitleDetailsPending";
import { MediaSourceButton } from "@/components/MediaSourceButton";
import { OverviewText } from "@/components/OverviewText";
import { ParallaxScrollView } from "@/components/ParallaxPage";
import { PlayButton } from "@/components/PlayButton";
import { SimilarItems } from "@/components/SimilarItems";
import { CurrentSeries } from "@/components/series/CurrentSeries";
import { SeasonEpisodesCarousel } from "@/components/series/SeasonEpisodesCarousel";
import { NeonBoard, typeAccent } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import useDefaultPlaySettings from "@/hooks/useDefaultPlaySettings";
import { useFavorite } from "@/hooks/useFavorite";
import { useMarkAsPlayed } from "@/hooks/useMarkAsPlayed";
import { useSeriesOverview } from "@/hooks/useSeriesOverview";
import { useDownloadActions } from "@/providers/DownloadProvider";
import { apiAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { effectiveSettingsAtom } from "@/utils/atoms/settings";
import { useStackHeaderRight } from "@/utils/customHeaderSlot";
import { getItemImage } from "@/utils/getItemImage";
import { reconcileItemPlayOptions } from "@/utils/itemPlayOptions";
import { firstOverview } from "@/utils/jellyfin/showCards";
import { episodeThumbUrl, titleHeaderArt } from "@/utils/titlePageArtwork";
import { AddToWatchlist } from "./AddToWatchlist";
import { ItemHeader } from "./ItemHeader";
import { PlayInRemoteSessionButton } from "./PlayInRemoteSession";

const ItemContentTV = Platform.isTV
  ? require("./ItemContent.tv").ItemContentTV
  : null;

export type SelectedOptions = {
  bitrate: Bitrate;
  mediaSource: MediaSourceInfo | undefined;
  audioIndex: number | undefined;
  subtitleIndex: number;
};

interface ItemContentProps {
  item?: BaseItemDto | null;
  itemWithSources?: BaseItemDto | null;
  isLoading?: boolean;
  /**
   * Phones: the card whose tap opened the page, drawn until `item` arrives.
   * For display only. `item` and `itemWithSources` are always what the
   * server sent for this title, never a card.
   */
  preview?: BaseItemDto;
  /** Phones: the details did not load while the preview is showing. */
  detailsFailed?: boolean;
  onRetryDetails?: () => void;
  retryingDetails?: boolean;
}

type PlayOptionOverride = {
  itemId: string;
  options: SelectedOptions;
};

const EMPTY_ITEMS: BaseItemDto[] = [];
const EMPTY_ITEM: BaseItemDto = {};
const HEADER_IMAGE_STYLE = { width: "100%", height: "100%" } as const;
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;

// Mobile-specific implementation
const ItemContentMobile: React.FC<ItemContentProps> = ({
  item: details,
  itemWithSources,
  preview,
  detailsFailed,
  onRetryDetails,
  retryingDetails,
}) => {
  // What is drawn: the title's details, or until they arrive the tapped
  // card's title, artwork and year. Everything that acts on the title (Play,
  // sources and tracks, download, Played, Watchlist, the header buttons)
  // reads `details` and so waits for them.
  const item = details ?? preview;
  const api = useAtomValue(apiAtom);
  const isOffline = useOfflineMode();
  const { getDownloadedItemById } = useDownloadActions();
  // A download pins the tracks it was pulled with, and only the record knows
  // them: resolving against the server media source hands back an index for a
  // stream the local file may not contain.
  const downloadedTracks =
    isOffline && details?.Id
      ? getDownloadedItemById(details.Id)?.userData
      : undefined;
  const settings = useAtomValue(effectiveSettingsAtom);
  // Synchronous window dimensions replace async useOrientation(), eliminating
  // the UNKNOWN -> PORTRAIT_UP native bridge flip and 30pt layout jump on mount.
  const { width, height } = useWindowDimensions();
  const headerHeight = height >= width ? 230 : 200;
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  // Defer below-the-fold sections by 1 rAF on phones so warm Movie/Episode
  // taps commit above-the-fold content first with zero visible pop-in.
  const [showBelowFold, setShowBelowFold] = useState(() => Platform.isTV);
  useEffect(() => {
    if (Platform.isTV) return;
    const raf = requestAnimationFrame(() => setShowBelowFold(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  // Use itemWithSources for play settings since it has MediaSources data
  const {
    defaultAudioIndex,
    defaultBitrate,
    defaultMediaSource,
    defaultSubtitleIndex,
  } = useDefaultPlaySettings(itemWithSources ?? details, settings);

  const accent = typeAccent(item);
  useSetPageAccent(item ? accent : undefined);

  // An episode without a description of its own shows its show's. Asked for
  // only once the episode's details say it has none.
  const wantsShowOverview =
    !isOffline &&
    details?.Type === "Episode" &&
    !firstOverview(details.Overview);
  const showOverview = useSeriesOverview(details?.SeriesId, wantsShowOverview);
  const overview = firstOverview(
    item?.Overview,
    wantsShowOverview ? showOverview : undefined,
  );

  const defaults = useMemo<SelectedOptions>(
    () => ({
      bitrate: defaultBitrate,
      mediaSource: defaultMediaSource ?? undefined,
      subtitleIndex:
        downloadedTracks?.subtitleStreamIndex ?? defaultSubtitleIndex ?? -1,
      audioIndex: downloadedTracks?.audioStreamIndex ?? defaultAudioIndex,
    }),
    [
      defaultBitrate,
      defaultMediaSource,
      defaultSubtitleIndex,
      defaultAudioIndex,
      downloadedTracks?.subtitleStreamIndex,
      downloadedTracks?.audioStreamIndex,
    ],
  );

  // Synchronous user-override merged with defaults via useMemo: eliminates the
  // render-time setState abort AND post-mount useEffect double-render, and
  // resets automatically when switching episodes in place without unmounting.
  const [override, setOverride] = useState<PlayOptionOverride | null>(null);
  const mediaSources = (itemWithSources ?? details)?.MediaSources;
  const activeOverride =
    override && details?.Id && override.itemId === details.Id
      ? override.options
      : undefined;
  const selectedOptions = useMemo<SelectedOptions>(
    () =>
      reconcileItemPlayOptions(
        activeOverride,
        defaults,
        mediaSources,
        activeOverride !== undefined,
      ),
    [activeOverride, defaults, mediaSources],
  );

  const detailsIdRef = useRef(details?.Id);
  detailsIdRef.current = details?.Id;
  const selectedOptionsRef = useRef(selectedOptions);
  selectedOptionsRef.current = selectedOptions;
  const getSelectedOptions = useCallback(() => selectedOptionsRef.current, []);

  const setSelectedOptions = useCallback<
    React.Dispatch<React.SetStateAction<SelectedOptions | undefined>>
  >((next) => {
    const currentItemId = detailsIdRef.current;
    if (!currentItemId) return;
    setOverride((prev) => {
      const base =
        prev && prev.itemId === currentItemId
          ? prev.options
          : selectedOptionsRef.current;
      const resolved = typeof next === "function" ? next(base) : next;
      return resolved ? { itemId: currentItemId, options: resolved } : null;
    });
  }, []);

  // Single shared sheet state for both the sliders button and <OptionRows />.
  const [mediaOptionsOpen, setMediaOptionsOpen] = useState(false);
  const openMediaOptions = useCallback(() => setMediaOptionsOpen(true), []);
  useEffect(() => {
    setMediaOptionsOpen(false);
  }, [item?.Id]);

  // Remember the active season across in-place episode switches inside
  // SeasonEpisodesCarousel so the horizontal episode strip stays mounted and
  // preserves its scroll position while the newly tapped episode loads.
  const lastEpisodeSeasonRef = useRef<{
    seriesId?: string | null;
    seasonId?: string | null;
    seasonName?: string | null;
  }>({});
  if (details?.Type === "Episode" && details.SeasonId) {
    lastEpisodeSeasonRef.current = {
      seriesId: details.SeriesId,
      seasonId: details.SeasonId,
      seasonName: details.SeasonName,
    };
  }
  const carouselItem = useMemo(() => {
    if (item?.Type !== "Episode") return undefined;
    if (details?.SeasonId) return details;
    if (
      item.SeriesId &&
      lastEpisodeSeasonRef.current.seriesId === item.SeriesId &&
      lastEpisodeSeasonRef.current.seasonId
    ) {
      return {
        ...item,
        SeasonId: lastEpisodeSeasonRef.current.seasonId,
        SeasonName: lastEpisodeSeasonRef.current.seasonName,
      };
    }
    return undefined;
  }, [item, details]);

  // Gate SimilarItems on ItemPeopleSections settling so Movie pages do not
  // measure SimilarItems at y ≈ 716pt before Cast & Actor rows lay out.
  const [peopleSettledForId, setPeopleSettledForId] = useState<string | null>(
    null,
  );
  const handlePeopleSettled = useCallback((settledId: string) => {
    setPeopleSettledForId(settledId);
  }, []);
  const peopleSettled =
    isOffline || (!!details?.Id && peopleSettledForId === details.Id);

  // Header actions need identity and title, not playback-source DTO changes.
  const headerItem = useMemo<BaseItemDto | undefined>(
    () =>
      details?.Id
        ? { Id: details.Id, Type: details.Type, Name: details.Name }
        : undefined,
    [details?.Id, details?.Type, details?.Name],
  );
  const showRemoteSessionButton =
    !!headerItem &&
    headerItem.Type !== "Program" &&
    !settings.hideRemoteSessionButton;
  const showWatchlistButton =
    !!headerItem &&
    headerItem.Type !== "Program" &&
    Boolean(settings.streamyStatsServerUrl) &&
    !settings.hideWatchlistsTab;
  const hasHeaderActions = showRemoteSessionButton || showWatchlistButton;
  const headerReady = !!itemWithSources && hasHeaderActions;
  const headerActions = useMemo(
    () =>
      headerItem && hasHeaderActions ? (
        <HeaderButtonGroup>
          {showRemoteSessionButton && (
            <PlayInRemoteSessionButton
              item={headerItem}
              getSelectedOptions={getSelectedOptions}
              size='large'
            />
          )}
          {showWatchlistButton && <AddToWatchlist item={headerItem} />}
        </HeaderButtonGroup>
      ) : null,
    [
      headerItem,
      hasHeaderActions,
      showRemoteSessionButton,
      showWatchlistButton,
      getSelectedOptions,
    ],
  );
  // Bare glyphs over the backdrop — iOS 26 wraps the group in its glass pill.
  // Clear header actions if switching episodes in place while the new episode's
  // details are still loading so controls never act on the previous episode.
  useStackHeaderRight(headerReady ? () => headerActions : undefined, [
    headerReady,
    headerActions,
  ]);

  const { isFavorite, toggleFavorite } = useFavorite(details ?? EMPTY_ITEM);
  const allPlayed = !!details?.UserData?.Played;
  const markAsPlayedItems = useMemo(
    () => (details ? [details] : EMPTY_ITEMS),
    [details],
  );
  const togglePlayed = useMarkAsPlayed(markAsPlayedItems);
  const trailerLink = details?.RemoteTrailers?.[0]?.Url;
  const openTrailer = useCallback(async () => {
    if (!trailerLink) return;
    try {
      await Linking.openURL(trailerLink);
    } catch (err) {
      console.error("Failed to open trailer link:", err);
    }
  }, [trailerLink]);

  // Cached card thumbnail for Episodes rendered behind the full header still
  // so there is 0ms blank flash without BlurHash while the backdrop decodes.
  const episodePreviewUrl = useMemo(
    () => (item?.Type === "Episode" ? episodeThumbUrl(api, item) : null),
    [api, item],
  );
  const episodePreviewSource = useMemo(
    () => (episodePreviewUrl ? { uri: episodePreviewUrl } : undefined),
    [episodePreviewUrl],
  );
  const [loadedHeaderItemId, setLoadedHeaderItemId] = useState<string>();
  const handleHeaderImageLoad = useCallback(() => {
    if (item?.Id) setLoadedHeaderItemId(item.Id);
  }, [item?.Id]);

  if (!item) return null;

  const showStrip = item.Type !== "Program";
  // Whether the card can name the picture behind the title
  const headerArtOnCard =
    !details && !!api && !!getItemImage({ item, api, ...titleHeaderArt(item) });

  return (
    <View
      className='flex-1 relative'
      style={{
        paddingLeft: insets.left,
        paddingRight: insets.right,
        backgroundColor: NeonBoard.stage,
      }}
    >
      <ParallaxScrollView
        className='flex-1'
        headerHeight={headerHeight}
        overlap={item.Type === "Movie" ? 64 : 40}
        scrollResetKey={item.Id}
        headerImage={
          <View style={{ flex: 1 }}>
            {details || headerArtOnCard ? (
              <>
                {episodePreviewSource && loadedHeaderItemId !== item.Id ? (
                  <Image
                    source={episodePreviewSource}
                    transition={0}
                    contentFit='cover'
                    decodeFormat={ANDROID_DECODE_FORMAT}
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}
                <ItemImage
                  // The address a card's tap has already started downloading;
                  // drawn as it arrives, without the 0.3 s fade
                  {...titleHeaderArt(item)}
                  priority='high'
                  transition={0}
                  item={item}
                  onLoad={handleHeaderImageLoad}
                  style={HEADER_IMAGE_STYLE}
                />
              </>
            ) : (
              // The card names no picture for here: left empty until the
              // details say which one, rather than marked as missing
              <View style={{ flex: 1, backgroundColor: NeonBoard.card }} />
            )}
          </View>
        }
      >
        <View className='flex flex-col bg-transparent shrink'>
          <ItemHeader item={item} />

          {!details &&
            (detailsFailed && onRetryDetails ? (
              <TitleDetailsFailed
                onRetry={onRetryDetails}
                retrying={retryingDetails}
              />
            ) : (
              <ItemControlsPending strip={showStrip} />
            ))}

          {details && (
            <View
              className='flex flex-row items-stretch'
              style={{
                paddingHorizontal: Sizes.gutter,
                gap: 10,
                marginTop: 14,
                marginBottom: 12,
              }}
            >
              <PlayButton selectedOptions={selectedOptions} item={details} />
              {!isOffline && (
                <MediaSourceButton
                  selectedOptions={selectedOptions}
                  setSelectedOptions={setSelectedOptions}
                  item={itemWithSources}
                  accent={accent}
                  open={mediaOptionsOpen}
                  onOpenChange={setMediaOptionsOpen}
                />
              )}
            </View>
          )}

          {details && showStrip && (
            <ActionStrip>
              <ActionCell
                icon={
                  <Feather
                    name='heart'
                    size={18}
                    color={isFavorite ? NeonBoard.volt : NeonBoard.text}
                  />
                }
                label={t("item.watchlist")}
                active={!!isFavorite}
                onPress={toggleFavorite}
              />
              <ActionCell
                divider
                icon={
                  <Feather
                    name='check-circle'
                    size={18}
                    color={allPlayed ? NeonBoard.green : NeonBoard.text}
                  />
                }
                label={t("item.played")}
                active={allPlayed}
                accent={NeonBoard.green}
                onPress={() => void togglePlayed(!allPlayed)}
              />
              {!isOffline && itemWithSources ? (
                <DownloadSingleItem
                  item={itemWithSources}
                  label={t("item.download")}
                  divider
                />
              ) : null}
              {trailerLink ? (
                <ActionCell
                  divider
                  icon={
                    <Feather name='film' size={18} color={NeonBoard.text} />
                  }
                  label={t("item.trailer")}
                  onPress={openTrailer}
                />
              ) : null}
            </ActionStrip>
          )}

          {carouselItem && <SeasonEpisodesCarousel item={carouselItem} />}

          {details &&
            !isOffline &&
            selectedOptions.mediaSource?.MediaStreams &&
            selectedOptions.mediaSource.MediaStreams.length > 0 && (
              <OptionRows
                selectedOptions={selectedOptions}
                onPress={openMediaOptions}
              />
            )}

          <OverviewText
            key={item.Id}
            text={overview}
            accent={accent}
            style={{
              paddingHorizontal: Sizes.gutter,
              paddingVertical: 14,
              borderBottomWidth: 1,
              borderBottomColor: NeonBoard.line,
            }}
          />

          {/* These wait for the details, as they always have; with the
              details here, `item` is the details */}
          {showBelowFold && details && item.Type !== "Program" && (
            <>
              {item.Type === "Episode" && !isOffline && (
                <CurrentSeries item={item} className='mb-2' />
              )}

              <ItemPeopleSections
                key={details.Id}
                item={details}
                onSettled={handlePeopleSettled}
              />

              {!isOffline && (
                <SimilarItems
                  key={details.Id}
                  itemId={details.Id}
                  accent={accent}
                  ready={peopleSettled}
                />
              )}
            </>
          )}
        </View>
      </ParallaxScrollView>
    </View>
  );
};

// Memoize the mobile component
const MemoizedItemContentMobile = React.memo(ItemContentMobile);

// Exported component that renders TV or mobile version based on platform
export const ItemContent: React.FC<ItemContentProps> = (props) => {
  if (Platform.isTV && ItemContentTV) {
    // The TV page takes what it always took; the rest is for phones
    const { item, itemWithSources, isLoading } = props;
    return (
      <ItemContentTV
        item={item}
        itemWithSources={itemWithSources}
        isLoading={isLoading}
      />
    );
  }
  const shown = props.item ?? props.preview;
  if (!shown) return null;
  // Keep ParallaxScrollView & SeasonEpisodesCarousel mounted across in-place
  // episode switches; per-item substate (OverviewText, ItemPeopleSections,
  // SimilarItems, play option override, scroll offset) resets cleanly by id.
  return <MemoizedItemContentMobile {...props} />;
};
