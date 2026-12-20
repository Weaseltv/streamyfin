import { Ionicons } from "@expo/vector-icons";
import { HardwareAccelerationType } from "@jellyfin/sdk/lib/generated-client";
import {
  GeneralCommandType,
  PlaystateCommand,
  type SessionInfoDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getSessionApi } from "@jellyfin/sdk/lib/utils/api/session-api";
import { FlashList } from "@shopify/flash-list";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { InteractionManager, Platform, Pressable, View } from "react-native";
import { Slider } from "react-native-awesome-slider";
import { useSharedValue } from "react-native-reanimated";
import { Badge } from "@/components/Badge";
import { LoadingLine } from "@/components/common/LoadingLine";
import { NeonProgress } from "@/components/common/NeonProgress";
import { Text } from "@/components/common/Text";
import Poster from "@/components/posters/Poster";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { useInterval } from "@/hooks/useInterval";
import { useSessions } from "@/hooks/useSessions";
import { apiAtom } from "@/providers/JellyfinProvider";
import { formatBitrate } from "@/utils/bitrate";
import { formatEpisodeNumber } from "@/utils/episodes";
import { imageWidthFor } from "@/utils/imageSizes";
import { getPrimaryImageUrl } from "@/utils/jellyfin/image/getPrimaryImageUrl";
import { useNavTimingStage } from "@/utils/navTiming";
import { formatTimeString } from "@/utils/time";

const POSTER_IMAGE_WIDTH = imageWidthFor(64);

const SLIDER_THEME = {
  maximumTrackTintColor: NeonBoard.line2,
  minimumTrackTintColor: NeonBoard.volt,
};

const SLIDER_CONTAINER_STYLE = { borderRadius: 2 };
const SLIDER_SLOT_STYLE = { height: 28, justifyContent: "center" as const };
const CONTROLS_ROW_STYLE = {
  flexDirection: "row" as const,
  marginTop: 8,
  gap: 16,
  justifyContent: "center" as const,
};
const STREAM_ROW_FIRST_STYLE = { flexDirection: "column" as const };
const STREAM_ROW_STYLE = { flexDirection: "column" as const, paddingTop: 8 };
const SLIDER_THUMB_STYLE = {
  width: 14,
  height: 14,
  borderRadius: 7,
  backgroundColor: NeonBoard.text,
};

const renderNullBubble = () => null;
const renderSliderThumb = () => <View style={SLIDER_THUMB_STYLE} />;

const TRANSCODING_ICON_MAP = {
  bitrate: (
    <Ionicons name='speedometer-outline' size={12} color={NeonBoard.mid} />
  ),
  codec: <Ionicons name='layers-outline' size={12} color={NeonBoard.mid} />,
  videoRange: (
    <Ionicons name='color-palette-outline' size={12} color={NeonBoard.mid} />
  ),
  resolution: <Ionicons name='film-outline' size={12} color={NeonBoard.mid} />,
  language: (
    <Ionicons name='language-outline' size={12} color={NeonBoard.mid} />
  ),
  audioChannels: (
    <Ionicons name='mic-outline' size={12} color={NeonBoard.mid} />
  ),
  hwType: (
    <Ionicons name='hardware-chip-outline' size={12} color={NeonBoard.mid} />
  ),
} as const;

const DEFAULT_TRANSCODING_ICON = (
  <Ionicons name='layers-outline' size={12} color={NeonBoard.mid} />
);

const LIST_CONTENT_STYLE = {
  paddingTop: Platform.OS === "android" ? 10 : 0,
  paddingHorizontal: Sizes.gutter,
  paddingBottom: 150,
};

const SESSION_CARD_STYLE = {
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
};

const TRANSCODING_CONTAINER_STYLE = {
  borderTopWidth: 1,
  borderTopColor: NeonBoard.line,
};

const sessionKeyExtractor = (item: SessionInfoDto) => item.Id || "";
const renderSessionItem = ({ item }: { item: SessionInfoDto }) => (
  <SessionCard session={item} />
);

/**
 * True only for globally routable unicast IPs. Skips empty strings, hostnames,
 * RFC1918 LANs, loopback, link-local, CGNAT (100.64.0.0/10), multicast, and
 * IPv6 local/ULA/loopback ranges so private sessions never call freeipapi.com.
 */
function isPublicIp(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return false;

  const ipv4Candidate = trimmed.startsWith("::ffff:")
    ? trimmed.slice(7)
    : trimmed;

  const v4 = ipv4Candidate.split(".");
  if (v4.length === 4 && v4.every((part) => /^\d{1,3}$/.test(part))) {
    const [a, b, c, d] = v4.map(Number);
    if (a > 255 || b > 255 || c > 255 || d > 255) return false;
    if (a === 0) return false;
    if (a === 10) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a >= 224) return false;
    return true;
  }

  if (!trimmed.includes(":") || !/^[0-9a-f:]+$/.test(trimmed)) return false;
  if (trimmed === "::" || trimmed === "::1") return false;
  const firstGroup = trimmed.split(":")[0] || "0";
  const first = Number.parseInt(firstGroup, 16);
  if (Number.isNaN(first)) return false;
  if ((first & 0xfe00) === 0xfc00) return false;
  if ((first & 0xffc0) === 0xfe80) return false;
  if ((first & 0xff00) === 0xff00) return false;
  return true;
}

function computeRemainingTicks(
  duration?: number | null,
  position?: number | null,
): number {
  if (
    duration !== null &&
    duration !== undefined &&
    position !== null &&
    position !== undefined
  ) {
    return Math.max(0, duration - position);
  }
  return 0;
}

export default function SessionsPage() {
  const { sessions, isLoading } = useSessions();
  const { t } = useTranslation();
  useNavTimingStage("sessions", "page", "content", !isLoading);
  useNavTimingStage("sessions", "page", "full", !isLoading);

  if (isLoading) return <LoadingLine />;

  if (!sessions || sessions.length === 0)
    return (
      <View className='h-full w-full flex justify-center items-center'>
        <Text variant='body' muted>
          {t("home.sessions.no_active_sessions")}
        </Text>
      </View>
    );

  return (
    <FlashList
      contentInsetAdjustmentBehavior='automatic'
      contentContainerStyle={LIST_CONTENT_STYLE}
      data={sessions}
      renderItem={renderSessionItem}
      keyExtractor={sessionKeyExtractor}
    />
  );
}

interface SessionTimelineProps {
  sessionId?: string | null;
  runTimeTicks: number;
  positionTicks?: number | null;
  isPaused: boolean;
  canSeek: boolean;
}

const InteractiveSeekSlider = memo(function InteractiveSeekSlider({
  runTimeTicks,
  remainingTicks,
  onSeek,
}: {
  runTimeTicks: number;
  remainingTicks: number;
  onSeek: (positionValue: number) => void;
}) {
  // Scrubber: position in ticks on a slider over the item's runtime. While the
  // user drags, the server's position updates are ignored so the thumb does
  // not jump back; releasing sends a Seek to the device.
  const initialPosition = Math.max(0, runTimeTicks - remainingTicks);
  const seekProgress = useSharedValue(initialPosition);
  const seekMin = useSharedValue(0);
  const seekMax = useSharedValue(runTimeTicks > 0 ? runTimeTicks : 1);
  const scrubbing = useRef(false);

  useEffect(() => {
    seekMax.value = runTimeTicks > 0 ? runTimeTicks : 1;
  }, [runTimeTicks, seekMax]);

  useEffect(() => {
    if (!scrubbing.current && runTimeTicks > 0) {
      seekProgress.value = Math.max(0, runTimeTicks - remainingTicks);
    }
  }, [remainingTicks, runTimeTicks, seekProgress]);

  const handleSlidingStart = useCallback(() => {
    scrubbing.current = true;
  }, []);

  const handleSlidingComplete = useCallback(
    (value: number) => {
      scrubbing.current = false;
      onSeek(value);
    },
    [onSeek],
  );

  return (
    <Slider
      theme={SLIDER_THEME}
      progress={seekProgress}
      minimumValue={seekMin}
      maximumValue={seekMax}
      onSlidingStart={handleSlidingStart}
      onSlidingComplete={handleSlidingComplete}
      sliderHeight={4}
      containerStyle={SLIDER_CONTAINER_STYLE}
      renderBubble={renderNullBubble}
      renderThumb={renderSliderThumb}
    />
  );
});

/**
 * Isolated 1-second playback clock + seek scrubber so per-second ticks never
 * re-render `SessionCard`, `<Poster>`, or `<TranscodingView>`.
 */
const SessionTimeline = memo(function SessionTimeline({
  sessionId,
  runTimeTicks,
  positionTicks,
  isPaused,
  canSeek,
}: SessionTimelineProps) {
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const [remainingTicks, setRemainingTicks] = useState<number>(() =>
    computeRemainingTicks(runTimeTicks, positionTicks),
  );
  const [sliderMounted, setSliderMounted] = useState(false);

  useEffect(() => {
    setRemainingTicks(computeRemainingTicks(runTimeTicks, positionTicks));
  }, [runTimeTicks, positionTicks]);

  useEffect(() => {
    if (!canSeek || sliderMounted) return;
    const rafId = requestAnimationFrame(() => setSliderMounted(true));
    return () => cancelAnimationFrame(rafId);
  }, [canSeek, sliderMounted]);

  const tick = useCallback(() => {
    setRemainingTicks((prev) => Math.max(0, prev - 10_000_000));
  }, []);

  useInterval(tick, isPaused ? null : 1000);

  const handleSeek = useCallback(
    async (positionValue: number) => {
      if (!api || !sessionId) return;
      const ticks = Math.round(
        Math.min(Math.max(positionValue, 0), runTimeTicks),
      );
      setRemainingTicks(Math.max(0, runTimeTicks - ticks));
      try {
        await getSessionApi(api).sendPlaystateCommand({
          sessionId,
          command: PlaystateCommand.Seek,
          seekPositionTicks: ticks,
        });
      } catch (error) {
        console.error("Error sending seek command:", error);
      }
    },
    [api, sessionId, runTimeTicks],
  );

  const handleSlidingComplete = useCallback(
    (value: number) => {
      void handleSeek(value);
    },
    [handleSeek],
  );

  const progressRatio =
    runTimeTicks > 0
      ? Math.max(0, Math.min(1, (runTimeTicks - remainingTicks) / runTimeTicks))
      : 0;

  return (
    <>
      <View className='flex flex-row justify-between align-bottom mb-1'>
        <View className='-ml-0.5'>
          {!isPaused ? (
            <Ionicons name='play' size={14} color={NeonBoard.volt} />
          ) : (
            <Ionicons name='pause' size={14} color={NeonBoard.mid} />
          )}
        </View>
        <Text variant='caption' muted>
          {formatTimeString(Math.max(0, runTimeTicks - remainingTicks), "tick")}
        </Text>
        <Text variant='caption' muted className='text-right'>
          {t("home.downloads.time_left", {
            time: formatTimeString(remainingTicks, "tick"),
          })}
        </Text>
      </View>
      {canSeek ? (
        <View style={SLIDER_SLOT_STYLE}>
          {sliderMounted ? (
            <InteractiveSeekSlider
              runTimeTicks={runTimeTicks}
              remainingTicks={remainingTicks}
              onSeek={handleSlidingComplete}
            />
          ) : (
            <NeonProgress progress={progressRatio} color={NeonBoard.volt} />
          )}
        </View>
      ) : (
        <NeonProgress progress={progressRatio} color={NeonBoard.volt} />
      )}
    </>
  );
});

interface SessionCardProps {
  session: SessionInfoDto;
}

const SessionCard = memo(function SessionCard({ session }: SessionCardProps) {
  const api = useAtomValue(apiAtom);
  const runTimeTicks = session.NowPlayingItem?.RunTimeTicks ?? 0;
  const canSeek = runTimeTicks > 0 && session.PlayState?.CanSeek !== false;
  const isPaused = Boolean(session.PlayState?.IsPaused);

  const posterUrl = useMemo(
    () =>
      getPrimaryImageUrl({
        api,
        item: session.NowPlayingItem,
        width: POSTER_IMAGE_WIDTH,
      }),
    [api, session.NowPlayingItem],
  );

  const remoteIp = session.RemoteEndPoint;
  const canLookupIp = isPublicIp(remoteIp);
  const [geoReady, setGeoReady] = useState(false);

  useEffect(() => {
    if (!canLookupIp || geoReady) return;
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      if (!cancelled) setGeoReady(true);
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [canLookupIp, geoReady]);

  const { data: ipInfo } = useQuery<{
    cityName?: string;
    countryCode?: string;
  }>({
    queryKey: ["ipinfo", remoteIp],
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!remoteIp) return {};
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4_000);
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        // Plain fetch: NEVER pass third-party GeoIP through api.axiosInstance
        // (leaks Jellyfin/proxy headers and a 401 would log the user out).
        const resp = await fetch(
          `https://freeipapi.com/api/json/${encodeURIComponent(remoteIp)}`,
          { signal: controller.signal },
        );
        if (!resp.ok) return {};
        return (await resp.json()) as {
          cityName?: string;
          countryCode?: string;
        };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    },
    enabled: canLookupIp && geoReady,
  });

  // Handle session controls
  const [isControlLoading, setIsControlLoading] = useState<
    Record<string, boolean>
  >({});

  const handleSystemCommand = useCallback(
    async (command: GeneralCommandType) => {
      if (!api || !session.Id) return false;

      setIsControlLoading((prev) => ({ ...prev, [command]: true }));

      try {
        await getSessionApi(api).sendSystemCommand({
          sessionId: session.Id,
          command,
        });
        return true;
      } catch (error) {
        console.error(`Error sending ${command} command:`, error);
        return false;
      } finally {
        setIsControlLoading((prev) => ({ ...prev, [command]: false }));
      }
    },
    [api, session.Id],
  );

  const handlePlaystateCommand = useCallback(
    async (command: PlaystateCommand) => {
      if (!api || !session.Id) return false;

      setIsControlLoading((prev) => ({ ...prev, [command]: true }));

      try {
        await getSessionApi(api).sendPlaystateCommand({
          sessionId: session.Id,
          command,
        });
        return true;
      } catch (error) {
        console.error(`Error sending playstate ${command} command:`, error);
        return false;
      } finally {
        setIsControlLoading((prev) => ({ ...prev, [command]: false }));
      }
    },
    [api, session.Id],
  );

  const handlePlayPause = useCallback(
    () => handlePlaystateCommand(PlaystateCommand.PlayPause),
    [handlePlaystateCommand],
  );
  const handleStop = useCallback(
    () => handlePlaystateCommand(PlaystateCommand.Stop),
    [handlePlaystateCommand],
  );
  const handlePrevious = useCallback(
    () => handlePlaystateCommand(PlaystateCommand.PreviousTrack),
    [handlePlaystateCommand],
  );
  const handleNext = useCallback(
    () => handlePlaystateCommand(PlaystateCommand.NextTrack),
    [handlePlaystateCommand],
  );
  const handleToggleMute = useCallback(
    () => handleSystemCommand(GeneralCommandType.ToggleMute),
    [handleSystemCommand],
  );
  const handleVolumeUp = useCallback(
    () => handleSystemCommand(GeneralCommandType.VolumeUp),
    [handleSystemCommand],
  );
  const handleVolumeDown = useCallback(
    () => handleSystemCommand(GeneralCommandType.VolumeDown),
    [handleSystemCommand],
  );

  return (
    <View className='flex flex-col mb-4' style={SESSION_CARD_STYLE}>
      <View className='flex flex-row py-3'>
        <View className='w-20 pr-4'>
          <Poster id={session.NowPlayingItem?.Id} url={posterUrl} />
        </View>
        <View className='w-full flex-1'>
          <View className='flex flex-row justify-between'>
            <View className='flex-1 pr-4'>
              {session.NowPlayingItem?.Type === "Episode" ? (
                <>
                  <Text variant='rowTitle'>{session.NowPlayingItem?.Name}</Text>
                  <Text numberOfLines={1} variant='meta' muted>
                    {`${formatEpisodeNumber(session.NowPlayingItem, { includeSeason: true })}`}
                    {" - "}
                    {session.NowPlayingItem.SeriesName}
                  </Text>
                </>
              ) : (
                <>
                  <Text variant='rowTitle'>{session.NowPlayingItem?.Name}</Text>
                  <Text variant='meta' muted>
                    {session.NowPlayingItem?.ProductionYear}
                  </Text>
                  <Text variant='meta' muted>
                    {session.NowPlayingItem?.SeriesName}
                  </Text>
                </>
              )}
            </View>
            <Text variant='caption' muted className='text-right'>
              {session.UserName}
              {"\n"}
              {session.Client}
              {"\n"}
              {session.DeviceName}
              {"\n"}
              {ipInfo?.cityName} {ipInfo?.countryCode}
            </Text>
          </View>
          <View className='flex-1' />
          <View className='flex flex-col align-bottom'>
            <SessionTimeline
              sessionId={session.Id}
              runTimeTicks={runTimeTicks}
              positionTicks={session.PlayState?.PositionTicks}
              isPaused={isPaused}
              canSeek={canSeek}
            />

            {/* Session controls */}
            <View style={CONTROLS_ROW_STYLE}>
              <Pressable
                onPress={handlePrevious}
                disabled={isControlLoading[PlaystateCommand.PreviousTrack]}
                style={({ pressed }) => ({
                  opacity: isControlLoading[PlaystateCommand.PreviousTrack]
                    ? 0.5
                    : pressed
                      ? 0.6
                      : 1,
                })}
              >
                <Ionicons
                  name='play-skip-back'
                  size={24}
                  color={NeonBoard.text}
                />
              </Pressable>

              <Pressable
                onPress={handlePlayPause}
                disabled={isControlLoading[PlaystateCommand.PlayPause]}
                style={({ pressed }) => ({
                  opacity: isControlLoading[PlaystateCommand.PlayPause]
                    ? 0.5
                    : pressed
                      ? 0.6
                      : 1,
                })}
              >
                {isPaused ? (
                  <Ionicons name='play' size={24} color={NeonBoard.text} />
                ) : (
                  <Ionicons name='pause' size={24} color={NeonBoard.text} />
                )}
              </Pressable>

              <Pressable
                onPress={handleStop}
                disabled={isControlLoading[PlaystateCommand.Stop]}
                style={({ pressed }) => ({
                  opacity: isControlLoading[PlaystateCommand.Stop]
                    ? 0.5
                    : pressed
                      ? 0.6
                      : 1,
                })}
              >
                <Ionicons name='stop' size={24} color={NeonBoard.text} />
              </Pressable>

              <Pressable
                onPress={handleNext}
                disabled={isControlLoading[PlaystateCommand.NextTrack]}
                style={({ pressed }) => ({
                  opacity: isControlLoading[PlaystateCommand.NextTrack]
                    ? 0.5
                    : pressed
                      ? 0.6
                      : 1,
                })}
              >
                <Ionicons
                  name='play-skip-forward'
                  size={24}
                  color={NeonBoard.text}
                />
              </Pressable>

              <Pressable
                onPress={handleVolumeDown}
                disabled={isControlLoading[GeneralCommandType.VolumeDown]}
                style={({ pressed }) => ({
                  opacity: isControlLoading[GeneralCommandType.VolumeDown]
                    ? 0.5
                    : pressed
                      ? 0.6
                      : 1,
                })}
              >
                <Ionicons name='volume-low' size={24} color={NeonBoard.text} />
              </Pressable>

              <Pressable
                onPress={handleToggleMute}
                disabled={isControlLoading[GeneralCommandType.ToggleMute]}
                style={({ pressed }) => ({
                  opacity: isControlLoading[GeneralCommandType.ToggleMute]
                    ? 0.5
                    : pressed
                      ? 0.6
                      : 1,
                })}
              >
                <Ionicons
                  name='volume-mute'
                  size={24}
                  color={
                    session.PlayState?.IsMuted ? NeonBoard.red : NeonBoard.text
                  }
                />
              </Pressable>

              <Pressable
                onPress={handleVolumeUp}
                disabled={isControlLoading[GeneralCommandType.VolumeUp]}
                style={({ pressed }) => ({
                  opacity: isControlLoading[GeneralCommandType.VolumeUp]
                    ? 0.5
                    : pressed
                      ? 0.6
                      : 1,
                })}
              >
                <Ionicons name='volume-high' size={24} color={NeonBoard.text} />
              </Pressable>
            </View>
          </View>
        </View>
      </View>
      <TranscodingView session={session} />
    </View>
  );
});

interface TranscodingBadgesProps {
  properties: StreamProps;
}

const formatTranscodingVal = (key: string, val: any) => {
  switch (key) {
    case "bitrate":
      return formatBitrate(val);
    case "hwType":
      return val === HardwareAccelerationType.None ? "sw" : "hw";
    default:
      return val;
  }
};

const BADGE_STYLE = { marginRight: 4, marginBottom: 4 };

const TranscodingBadges = memo(function TranscodingBadges({
  properties,
}: TranscodingBadgesProps) {
  return Object.entries(properties)
    .filter(([_, value]) => value !== undefined && value !== null)
    .map(([key]) => (
      <Badge
        key={key}
        variant='outline'
        style={BADGE_STYLE}
        text={formatTranscodingVal(key, properties[key as keyof StreamProps])}
        iconLeft={
          TRANSCODING_ICON_MAP[key as keyof typeof TRANSCODING_ICON_MAP] ??
          DEFAULT_TRANSCODING_ICON
        }
      />
    ));
});

interface StreamProps {
  hwType?: HardwareAccelerationType | null | undefined;
  resolution?: string | null | undefined;
  language?: string | null | undefined;
  codec?: string | null | undefined;
  bitrate?: number | null | undefined;
  videoRange?: string | null | undefined;
  audioChannels?: string | null | undefined;
}

interface TranscodingStreamViewProps {
  title: string | undefined;
  value?: string;
  isTranscoding: boolean;
  transcodeValue?: string | undefined | null;
  properties: StreamProps;
  transcodeProperties?: StreamProps;
  first?: boolean;
}

const TranscodingStreamView = memo(function TranscodingStreamView({
  title,
  isTranscoding,
  properties,
  transcodeProperties,
  first = false,
}: TranscodingStreamViewProps) {
  return (
    <View style={first ? STREAM_ROW_FIRST_STYLE : STREAM_ROW_STYLE}>
      <View className='flex flex-row'>
        <Text
          variant='eyebrow'
          muted
          className='w-20 text-right pr-4'
          style={{ paddingTop: 3 }}
        >
          {title}
        </Text>
        <View className='flex-1 flex-row flex-wrap'>
          <TranscodingBadges properties={properties} />
        </View>
      </View>
      {isTranscoding && transcodeProperties ? (
        <View className='flex flex-row'>
          <View className='w-20 items-end pr-4'>
            <Ionicons
              name='return-down-forward'
              size={14}
              color={NeonBoard.mid}
            />
          </View>
          <View className='flex-1 flex-row flex-wrap mt-1'>
            <TranscodingBadges properties={transcodeProperties} />
          </View>
        </View>
      ) : null}
    </View>
  );
});

const TranscodingView = memo(function TranscodingView({
  session,
}: SessionCardProps) {
  const { t } = useTranslation();
  const videoStream = useMemo(() => {
    return session.NowPlayingItem?.MediaStreams?.find(
      (s) => s.Type === "Video",
    );
  }, [session.NowPlayingItem?.MediaStreams]);

  const audioStream = useMemo(() => {
    const index = session.PlayState?.AudioStreamIndex;
    return index !== null && index !== undefined
      ? session.NowPlayingItem?.MediaStreams?.[index]
      : undefined;
  }, [
    session.PlayState?.AudioStreamIndex,
    session.NowPlayingItem?.MediaStreams,
  ]);

  const subtitleStream = useMemo(() => {
    const index = session.PlayState?.SubtitleStreamIndex;
    return index !== null && index !== undefined
      ? session.NowPlayingItem?.MediaStreams?.[index]
      : undefined;
  }, [
    session.PlayState?.SubtitleStreamIndex,
    session.NowPlayingItem?.MediaStreams,
  ]);

  const isTranscoding = Boolean(
    session.PlayState?.PlayMethod === "Transcode" && session.TranscodingInfo,
  );

  const videoStreamTitle = videoStream?.DisplayTitle?.split(" ")[0];
  const isVideoTranscoding = Boolean(
    isTranscoding && !session.TranscodingInfo?.IsVideoDirect,
  );

  const videoProperties = useMemo<StreamProps>(
    () => ({
      resolution: videoStreamTitle,
      bitrate: videoStream?.BitRate,
      codec: videoStream?.Codec,
    }),
    [videoStreamTitle, videoStream?.BitRate, videoStream?.Codec],
  );

  const videoTranscodeProperties = useMemo<StreamProps>(
    () => ({
      hwType: session.TranscodingInfo?.HardwareAccelerationType,
      bitrate: session.TranscodingInfo?.Bitrate,
      codec: session.TranscodingInfo?.VideoCodec,
    }),
    [
      session.TranscodingInfo?.HardwareAccelerationType,
      session.TranscodingInfo?.Bitrate,
      session.TranscodingInfo?.VideoCodec,
    ],
  );

  const audioProperties = useMemo<StreamProps>(
    () => ({
      language: audioStream?.Language,
      bitrate: audioStream?.BitRate,
      codec: audioStream?.Codec,
      audioChannels: audioStream?.ChannelLayout,
    }),
    [
      audioStream?.Language,
      audioStream?.BitRate,
      audioStream?.Codec,
      audioStream?.ChannelLayout,
    ],
  );

  const audioTranscodeProperties = useMemo<StreamProps>(
    () => ({
      codec: session.TranscodingInfo?.AudioCodec,
      audioChannels: session.TranscodingInfo?.AudioChannels?.toString(),
    }),
    [
      session.TranscodingInfo?.AudioCodec,
      session.TranscodingInfo?.AudioChannels,
    ],
  );

  const subtitleProperties = useMemo<StreamProps>(
    () => ({
      language: subtitleStream?.Language,
      codec: subtitleStream?.Codec,
    }),
    [subtitleStream?.Language, subtitleStream?.Codec],
  );

  return (
    <View
      className='flex flex-col pb-3 pt-2'
      style={TRANSCODING_CONTAINER_STYLE}
    >
      <TranscodingStreamView
        first
        title={t("common.video")}
        properties={videoProperties}
        transcodeProperties={videoTranscodeProperties}
        isTranscoding={isVideoTranscoding}
      />

      <TranscodingStreamView
        title={t("common.audio")}
        properties={audioProperties}
        transcodeProperties={audioTranscodeProperties}
        isTranscoding={isVideoTranscoding}
      />

      {subtitleStream && (
        <TranscodingStreamView
          title={t("common.subtitle")}
          isTranscoding={false}
          properties={subtitleProperties}
          transcodeValue={null}
        />
      )}
    </View>
  );
});
