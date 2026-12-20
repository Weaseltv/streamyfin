import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import i18next, { type TFunction } from "i18next";
import { useAtomValue } from "jotai";
import { memo, useCallback, useMemo } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { FastFeather } from "@/components/common/FastIcon";
import { NeonProgress } from "@/components/common/NeonProgress";
import { Image } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import { TouchableItemRouter } from "@/components/common/TouchableItemRouter";
import { NeonBoard } from "@/constants/Colors";
import { glowChip, glowRule, Sizes } from "@/constants/neon";
import { useDownloadedItem } from "@/hooks/useDownloadedItem";
import { usePlayMedia } from "@/hooks/usePlayMedia";
import { apiAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import {
  EPISODE_PILL_COLUMN_WIDTH,
  getEpisodePillLayout,
} from "@/utils/episodePill";
import { formatEpisodeNumber } from "@/utils/episodes";
import { episodeThumbUrl } from "@/utils/getItemImage";
import { formatAirDate, runtimeTicksToMinutes } from "@/utils/time";

const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;
const USE_GLOW = Platform.OS !== "android";

const MAX_AIR_DATE_CACHE_SIZE = 512;
const airDateCache = new Map<string, string | null>();
let airDateFormatter: Intl.DateTimeFormat | null = null;

function formatEpisodeAirDate(date: string | null | undefined): string | null {
  if (!date) return null;
  const cached = airDateCache.get(date);
  if (cached !== undefined) return cached;
  let formatted: string | null;
  try {
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) {
      formatted = null;
    } else {
      if (!airDateFormatter) {
        airDateFormatter = new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        });
      }
      formatted = airDateFormatter.format(parsed);
    }
  } catch {
    formatted = formatAirDate(date);
  }
  if (airDateCache.size >= MAX_AIR_DATE_CACHE_SIZE) {
    airDateCache.clear();
  }
  airDateCache.set(date, formatted);
  return formatted;
}

interface Props {
  episode: BaseItemDto;
  /** The episode carries the yellow tally (the current or next-up one). */
  current?: boolean;
  /** Shared by every row of the list (see getEpisodePillColumnWidth). */
  pillColumnWidth?: number;
  /** Hoisted playback handler from SeasonPicker; falls back to local hook if omitted. */
  onPlay?: (episode: BaseItemDto) => void;
}

/** "EP 3" or "EP 20–21": the label the pill shows. */
export const getEpisodePillLabel = (
  episode: BaseItemDto,
  t: TFunction = i18next.t,
) =>
  t("item.episode_number_short", {
    number: formatEpisodeNumber(episode, {
      fallback: "–",
      rangeSeparator: "–",
    }),
  });

/**
 * Fallback play button mounted ONLY when a caller omits `onPlay`, keeping
 * `usePlayMedia()`, `useAppRouter()`, `useNativePlayer()`, and `useOfflineMode()`
 * completely out of every episode row rendered inside `SeasonPicker`.
 */
const EpisodeFallbackPlayButton = memo(function EpisodeFallbackPlayButton({
  episode,
}: {
  episode: BaseItemDto;
}) {
  const playMedia = usePlayMedia();
  const isOffline = useOfflineMode();

  const handlePress = useCallback(() => {
    void playMedia(
      {
        itemId: episode.Id!,
        offline: isOffline,
        playbackPositionTicks: episode.UserData?.PlaybackPositionTicks ?? 0,
      },
      { item: episode },
    );
  }, [playMedia, episode, isOffline]);

  return (
    <Pressable
      hitSlop={8}
      accessibilityLabel={i18next.t("item.play")}
      onPress={handlePress}
      style={styles.playButton}
    >
      <FastFeather name='play' size={18} color={NeonBoard.show} />
    </Pressable>
  );
});

/**
 * A quiet episode pill in a fixed leading column keeps every thumbnail aligned.
 * Titles and metadata can wrap; the pill stays on one line even for long ranges.
 */
export const EpisodeRow = memo(function EpisodeRow({
  episode,
  current,
  pillColumnWidth = EPISODE_PILL_COLUMN_WIDTH,
  onPlay,
}: Props) {
  const api = useAtomValue(apiAtom);
  const downloaded = useDownloadedItem(episode.Id);
  const episodeLabel = getEpisodePillLabel(episode, i18next.t);
  const pill = getEpisodePillLayout(episodeLabel);
  const played = episode.UserData?.Played === true;
  const pct = (episode.UserData?.PlayedPercentage ?? 0) / 100;
  const thumb = useMemo(() => episodeThumbUrl(api, episode), [api, episode]);
  const thumbSource = useMemo(() => (thumb ? { uri: thumb } : null), [thumb]);
  const primaryTag = episode.ImageTags?.Primary;
  const thumbBlurhash = primaryTag
    ? episode.ImageBlurHashes?.Primary?.[primaryTag]
    : undefined;
  const thumbPlaceholder = useMemo(
    () => (thumbBlurhash ? { blurhash: thumbBlurhash } : undefined),
    [thumbBlurhash],
  );
  const meta = [
    formatEpisodeAirDate(episode.PremiereDate),
    episode.RunTimeTicks ? runtimeTicksToMinutes(episode.RunTimeTicks) : null,
    downloaded ? i18next.t("item.downloaded").toLowerCase() : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const pillColumnStyle = useMemo(
    () => [styles.pillColumn, { width: pillColumnWidth }],
    [pillColumnWidth],
  );
  const pillBoxStyle = useMemo(
    () => [styles.pillBox, { width: pill.width, height: pill.height }],
    [pill.width, pill.height],
  );
  const pillTextStyle = useMemo(
    () => [
      styles.pillText,
      { fontSize: pill.fontSize, lineHeight: pill.lineHeight },
    ],
    [pill.fontSize, pill.lineHeight],
  );

  const handlePlay = useCallback(() => {
    onPlay?.(episode);
  }, [onPlay, episode]);

  return (
    <TouchableItemRouter item={episode} style={styles.row}>
      {current ? <View style={SHOW_TALLY_STYLE} /> : null}
      <View style={pillColumnStyle}>
        <View style={pillBoxStyle}>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            adjustsFontSizeToFit={false}
            style={pillTextStyle}
          >
            {episodeLabel}
          </Text>
        </View>
      </View>
      <View style={styles.thumbFrame}>
        {thumbSource ? (
          <Image
            id={episode.Id}
            recyclingKey={episode.Id}
            source={thumbSource}
            placeholder={thumbPlaceholder}
            decodeFormat={ANDROID_DECODE_FORMAT}
            style={styles.thumbFull}
            contentFit='cover'
            cachePolicy='memory-disk'
            transition={0}
          />
        ) : null}
        {played ? (
          <View style={PLAYED_BADGE_STYLE}>
            <FastFeather name='check' size={11} color={NeonBoard.onAccent} />
          </View>
        ) : pct > 0 ? (
          <View style={styles.progressWrap}>
            <NeonProgress
              progress={pct}
              color={NeonBoard.show}
              glow={USE_GLOW}
            />
          </View>
        ) : null}
      </View>
      <View style={styles.titleColumn}>
        <Text variant='rowTitle' numberOfLines={2} style={styles.titleText}>
          {episode.Name}
        </Text>
        {meta ? (
          <Text variant='meta' muted numberOfLines={2} style={styles.metaText}>
            {meta}
          </Text>
        ) : null}
      </View>
      {onPlay ? (
        <Pressable
          hitSlop={8}
          accessibilityLabel={i18next.t("item.play")}
          onPress={handlePlay}
          style={styles.playButton}
        >
          <FastFeather name='play' size={18} color={NeonBoard.show} />
        </Pressable>
      ) : (
        <EpisodeFallbackPlayButton episode={episode} />
      )}
    </TouchableItemRouter>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: 76,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: Sizes.gutter,
    paddingRight: Sizes.gutter,
    paddingVertical: 8,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: NeonBoard.line,
  },
  tally: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: Sizes.tally,
    backgroundColor: NeonBoard.show,
  },
  pillColumn: {
    flexShrink: 0,
    alignItems: "center",
  },
  pillBox: {
    flexShrink: 0,
    justifyContent: "center",
    paddingHorizontal: 3,
    borderWidth: 1,
    borderColor: NeonBoard.line2,
    borderRadius: 4,
    backgroundColor: NeonBoard.inset,
  },
  pillText: {
    fontWeight: "500",
    textAlign: "center",
  },
  thumbFrame: {
    width: Sizes.thumbEpisode.w,
    height: Sizes.thumbEpisode.h,
    flexShrink: 0,
    borderWidth: 1,
    borderColor: NeonBoard.line,
    backgroundColor: NeonBoard.card2,
    overflow: "hidden",
  },
  thumbFull: {
    width: "100%",
    height: "100%",
  },
  playedBadge: {
    position: "absolute",
    top: 3,
    right: 3,
    width: 16,
    height: 16,
    backgroundColor: NeonBoard.green,
    alignItems: "center",
    justifyContent: "center",
  },
  progressWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  titleColumn: {
    flex: 1,
    minWidth: 0,
  },
  titleText: {
    fontSize: 14,
  },
  metaText: {
    marginTop: 4,
    fontSize: 11,
    lineHeight: 15,
  },
  playButton: {
    width: 28,
    flexShrink: 0,
    alignItems: "flex-end",
  },
});

const SHOW_TALLY_STYLE = USE_GLOW
  ? [styles.tally, glowRule(NeonBoard.show)]
  : styles.tally;
const PLAYED_BADGE_STYLE = USE_GLOW
  ? [styles.playedBadge, glowChip(NeonBoard.green)]
  : styles.playedBadge;
