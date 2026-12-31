import type { StyleProp, ViewStyle } from "react-native";

export type OnLoadEventPayload = {
  url: string;
};

export type OnPlaybackStateChangePayload = {
  isPaused?: boolean;
  isPlaying?: boolean;
  isLoading?: boolean;
  isReadyToSeek?: boolean;
  /** Android: the file has run out. The player pauses itself there. */
  isEnded?: boolean;
};

export type OnProgressEventPayload = {
  position: number;
  duration: number;
  progress: number;
  /** Seconds of video buffered ahead of current position */
  cacheSeconds: number;
};

export type OnErrorEventPayload = {
  error: string;
  /**
   * mpv's end-file reason for a terminal failure ("error"). Absent for errors
   * raised outside playback, e.g. a renderer that failed to start.
   */
  reason?: string;
  /** mpv error code (`MPV_ERROR_*`), negative. Absent when mpv gave none. */
  mpvErrorCode?: number;
};

export type OnTracksReadyEventPayload = Record<string, never>;

export type OnPictureInPictureChangePayload = {
  isActive: boolean;
};

export type NowPlayingMetadata = {
  title?: string;
  artist?: string;
  albumTitle?: string;
  artworkUri?: string;
  /** Custom proxy auth headers for fetching the artwork. */
  artworkHeaders?: Record<string, string>;
};

export type MpvPlayerModuleEvents = {
  onChange: (params: ChangeEventPayload) => void;
};

export type ChangeEventPayload = {
  value: string;
};

export type VideoSource = {
  url: string;
  headers?: Record<string, string>;
  externalSubtitles?: string[];
  /** Server origin for custom subtitle headers, including CDN video sources. */
  externalSubtitleBaseUrl?: string;
  /**
   * Position in `externalSubtitles` of the initially-selected sidecar, or -1
   * when none is. Native waits on that one alone before signalling readiness
   * and adds the rest in the background — see the iOS/Android renderers.
   */
  initialExternalSubtitleIndex?: number;
  startPosition?: number;
  autoplay?: boolean;
  /** MPV subtitle track ID to select on start (1-based, -1 to disable) */
  initialSubtitleId?: number;
  /** MPV audio track ID to select on start (1-based) */
  initialAudioId?: number;
  /** MPV cache/buffer configuration */
  cacheConfig?: {
    /** Whether caching is enabled: "auto" (default), "yes", or "no" */
    enabled?: "auto" | "yes" | "no";
    /** Seconds of video to buffer (default: 10, range: 5-120) */
    cacheSeconds?: number;
    /** Maximum cache size in MB (default: 150, range: 50-500) */
    maxBytes?: number;
    /** Maximum backward cache size in MB (default: 50, range: 25-200) */
    maxBackBytes?: number;
  };
  /** MPV video output driver (Android only) */
  voDriver?: "gpu-next" | "gpu";
};

export type MpvPlayerViewProps = {
  source?: VideoSource;
  style?: StyleProp<ViewStyle>;
  /** Metadata for iOS Control Center and Lock Screen now playing info */
  nowPlayingMetadata?: NowPlayingMetadata;
  onLoad?: (event: { nativeEvent: OnLoadEventPayload }) => void;
  onPlaybackStateChange?: (event: {
    nativeEvent: OnPlaybackStateChangePayload;
  }) => void;
  onProgress?: (event: { nativeEvent: OnProgressEventPayload }) => void;
  onError?: (event: { nativeEvent: OnErrorEventPayload }) => void;
  onTracksReady?: (event: { nativeEvent: OnTracksReadyEventPayload }) => void;
  onPictureInPictureChange?: (event: {
    nativeEvent: OnPictureInPictureChangePayload;
  }) => void;
};

export interface MpvPlayerViewRef {
  play: () => Promise<void>;
  pause: () => Promise<void>;
  /**
   * Invalidate queued work and schedule playback/surface cleanup. Native
   * engine handles remain retained under the Android safety policy. The
   * promise acknowledges scheduling, not native memory reclamation.
   */
  destroy: () => Promise<void>;
  // Pre-libmpv-1.0 alias (kept for source-history reference):
  // stop: () => Promise<void>;
  seekTo: (position: number) => Promise<void>;
  seekBy: (offset: number) => Promise<void>;
  setSpeed: (speed: number) => Promise<void>;
  getSpeed: () => Promise<number>;
  isPaused: () => Promise<boolean>;
  getCurrentPosition: () => Promise<number>;
  getDuration: () => Promise<number>;
  /**
   * Android resolves `false` when the system refused picture-in-picture
   * (disabled for the app, unsupported, no activity); iOS resolves nothing.
   */
  startPictureInPicture: () => Promise<boolean | undefined>;
  stopPictureInPicture: () => Promise<void>;
  isPictureInPictureSupported: () => Promise<boolean>;
  isPictureInPictureActive: () => Promise<boolean>;
  // Subtitle controls
  getSubtitleTracks: () => Promise<SubtitleTrack[]>;
  /** Stable native view identity across imperative wrapper refreshes. */
  getSubtitleSelectionOwner?: () => object | null | undefined;
  ensureExternalSubtitle?: (url: string, ordinal: number) => Promise<boolean>;
  setSubtitleTrack: (trackId: number) => Promise<void>;
  disableSubtitles: () => Promise<void>;
  getCurrentSubtitleTrack: () => Promise<number>;
  addSubtitleFile: (url: string, select?: boolean) => Promise<void>;
  // Subtitle positioning
  setSubtitlePosition: (position: number) => Promise<void>;
  setSubtitleScale: (scale: number) => Promise<void>;
  setSubtitleMarginY: (margin: number) => Promise<void>;
  setSubtitleAlignX: (alignment: "left" | "center" | "right") => Promise<void>;
  setSubtitleAlignY: (alignment: "top" | "center" | "bottom") => Promise<void>;
  setSubtitleFontSize: (size: number) => Promise<void>;
  setSubtitleBackgroundColor: (color: string) => Promise<void>;
  setSubtitleBorderStyle: (
    style: "outline-and-shadow" | "background-box",
  ) => Promise<void>;
  setSubtitleAssOverride: (mode: "no" | "force") => Promise<void>;
  /**
   * Android only (the iPhone player's audio and subtitle menu extras, same
   * mpv properties as iOS): sync offsets in seconds (`sub-delay`,
   * `audio-delay`), softvol gain in percent (`volume`, 100 = off), the
   * speech-clarity EQ and the mono downmix (`audio-channels`).
   */
  setSubtitleDelay?: (seconds: number) => Promise<void>;
  setAudioDelay?: (seconds: number) => Promise<void>;
  setVolumeBoost?: (percent: number) => Promise<void>;
  setDialogueBoost?: (enabled: boolean) => Promise<void>;
  setMonoAudio?: (enabled: boolean) => Promise<void>;
  // Audio controls
  getAudioTracks: () => Promise<AudioTrack[]>;
  setAudioTrack: (trackId: number) => Promise<void>;
  getCurrentAudioTrack: () => Promise<number>;
  // Video scaling
  setZoomedToFill: (zoomed: boolean) => Promise<void>;
  isZoomedToFill: () => Promise<boolean>;
  // Technical info
  getTechnicalInfo: () => Promise<TechnicalInfo>;
}

export type SubtitleTrack = {
  id: number;
  title?: string;
  lang?: string;
  /** Subtitle codec (mpv `codec`), e.g. "subrip", "ass", "hdmv_pgs_subtitle". */
  codec?: string;
  /** True if loaded from a separate file via `sub-add` (mpv `external`). */
  external?: boolean;
  /** For external tracks: the exact URL/path it was loaded from (mpv `external-filename`). */
  externalFilename?: string;
  /** Original source-list ordinal; Android may prepare a sparse sidecar set. */
  externalOrdinal?: number;
  /** FFmpeg stream index (mpv `ff-index`); not guaranteed for non-lavf demuxers. */
  ffIndex?: number;
  selected?: boolean;
};

export type AudioTrack = {
  id: number;
  title?: string;
  lang?: string;
  codec?: string;
  channels?: number;
  selected?: boolean;
};

export type TechnicalInfo = {
  videoWidth?: number;
  videoHeight?: number;
  videoCodec?: string;
  audioCodec?: string;
  fps?: number;
  videoBitrate?: number;
  audioBitrate?: number;
  cacheSeconds?: number;
  /** Configured demuxer forward cache cap (MiB), read back from mpv */
  demuxerMaxBytes?: number;
  /** Configured demuxer backward cache cap (MiB), read back from mpv */
  demuxerMaxBackBytes?: number;
  /** Configured cache-secs floor, read back from mpv */
  cacheSecsLimit?: number;
  droppedFrames?: number;
  /** Active video output driver (read from MPV at runtime) */
  voDriver?: string;
  /** Active hardware decoder (read from MPV at runtime) */
  hwdec?: string;
  /** Estimated video output fps (mpv "estimated-vf-fps") */
  estimatedVfFps?: number;
  // ---- Extended fields (primarily ExoPlayer-backed; MPV may fill some) ----
  /** Derived HDR format: "SDR" | "HDR10" | "HDR10+" | "HLG" | null */
  hdrFormat?: string;
  /** Color space, e.g. "BT.709" / "BT.2020" */
  colorSpace?: string;
  /** Color range: "Limited" / "Full" */
  colorRange?: string;
  /** Color transfer: "SDR" / "ST2084 (PQ)" / "HLG" */
  colorTransfer?: string;
  /** Decoder path: "hardware" (MediaCodec) or "software" (FFmpeg extension) */
  decoderType?: string;
  /** Instantiated decoder name, e.g. "c2.amlogic.hevc.decoder" */
  decoderName?: string;
  /** Active audio channel count (2 = stereo, 6 = 5.1, 8 = 7.1) */
  audioChannels?: number;
  /** Active audio sample rate in Hz */
  audioSampleRate?: number;
  /**
   * Raw codec tag from the container, e.g. "hev1.2.4.L153.B0". Encodes
   * profile / tier / level / constraint bytes per ISO/IEC 14496-15. Power
   * users can decode this manually; it's how Jellyfin's HEVC level cap
   * (153 = Level 5.1) is checked against the file.
   */
  videoCodecs?: string;
};
