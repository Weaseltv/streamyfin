import type {
  BaseItemDto,
  MediaSourceInfo,
  UserItemDataDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import { Bitrate } from "@/components/BitrateSelector";

/**
 * Represents the data for downloaded trickplay files.
 */
export interface TrickPlayData {
  /** The local directory path where trickplay image sheets are stored. */
  path: string;
  /** The total size of all trickplay images in bytes. */
  size: number;
}

/**
 * Represents the user data for a downloaded item.
 */
interface UserData {
  subtitleStreamIndex: number;
  /** The last known audio stream index. */
  audioStreamIndex: number;
  /** Whether the downloaded file was transcoded (has only one audio track). */
  isTranscoded: boolean;
}

/** Represents a segment of time in a media item, used for intro/credit skipping. */
export interface MediaTimeSegment {
  startTime: number;
  endTime: number;
  text: string;
}

export interface Segment {
  startTime: number;
  endTime: number;
  text: string;
}

/** Represents a single downloaded media item with all necessary metadata for offline playback. */
export interface DownloadedItem {
  /** The Jellyfin item DTO. */
  item: BaseItemDto;
  /** The media source information. */
  mediaSource: MediaSourceInfo;
  /** The local file path of the downloaded video. */
  videoFilePath: string;
  /** The size of the video file in bytes. */
  videoFileSize: number;
  /** The video filename (for easy File object reconstruction). Optional for backwards compatibility. */
  videoFileName?: string;
  /** The local file path of the downloaded trickplay images. */
  trickPlayData?: TrickPlayData;
  /** The intro segments for the item. */
  introSegments?: MediaTimeSegment[];
  /** The credit segments for the item. */
  creditSegments?: MediaTimeSegment[];
  /** The user data for the item. */
  userData: UserData;
  /** The person whose watched mark and position `item.UserData` holds. */
  progressUserId?: string;
  /** Watched marks and positions of everyone else on this phone, by user ID. */
  otherProgress?: Record<string, UserItemDataDto | null | undefined>;
}
/**
 * Represents a downloaded Season, containing a map of its episodes.
 */
export interface DownloadedSeason {
  /**
   * Downloaded episodes by episode number. When two episodes have the same
   * number, the later one is stored under its item ID instead, so read the
   * number from the item, never from the key.
   */
  episodes: Record<string, DownloadedItem>;
}

/**
 * Represents a downloaded series, containing seasons and their episodes.
 */
export interface DownloadedSeries {
  /** The Jellyfin item DTO for the series. */
  seriesInfo: BaseItemDto;
  /** A map of season numbers to their downloaded season data. */
  seasons: Record<number, DownloadedSeason>;
}

/**
 * The main structure for all downloaded content stored locally.
 * This object is what will be saved to your local storage.
 */
export interface DownloadsDatabase {
  /** A map of movie IDs to their downloaded movie data. */
  movies: Record<string, DownloadedItem>;
  /** A map of series IDs to their downloaded series data. */
  series: Record<string, DownloadedSeries>;
  /** A map of IDs to downloaded items that are neither movies nor episodes */
  other: Record<string, DownloadedItem>;
}

/**
 * Represents the status of a download job.
 */
export type JobStatus = {
  /** Unique native event ownership for this attempt (legacy jobs omit it). */
  nativeItemId?: string;
  errorMessage?: string;
  /** Unique identifier for the download job (also the {@link itemId}) */
  id: string;
  /** The input URL for the media to be downloaded (passed in when first downloading) */
  inputUrl: string;
  /** The Jellyfin {@link BaseItemDto} associated with this job */
  item: BaseItemDto;
  /** The ID of the item being downloaded */
  itemId: string;
  /** The device ID where the download is occurring */
  deviceId: string;
  /** Download progress as a percentage (0-100) */
  progress: number;
  /** Current status of the download job */
  status:
    | "downloading" // The job is actively downloading
    | "error" // The job encountered an error
    | "pending" // The job is waiting to start
    | "completed" // The job has finished downloading
    | "queued"; // The job is queued to start
  /** Timestamp of when the job was created or last updated */
  timestamp: Date;
  /** The {@link MediaSourceInfo} for the download */
  mediaSource: MediaSourceInfo;
  /** The bit rate we are downloading the media file atq */
  maxBitrate: Bitrate;
  /** The number of bytes downloaded so far (optional) */
  bytesDownloaded?: number;
  /** The last time the download progress was updated (optional) */
  lastProgressUpdateTime?: Date;
  /** Current download speed in bytes per second (optional) */
  speed?: number;
  /** Estimated total size of the download in bytes (optional) this is used when we
   * download transcoded content because we don't know the size of the file until it's downloaded */
  estimatedTotalSizeBytes?: number;
  /** Timestamp of when the download actually started (optional) */
  startTime?: Date;
  /** Whether the download is being transcoded (optional) */
  isTranscoding?: boolean;
  /** Pre-downloaded trickplay data (optional) - downloaded before video starts */
  trickPlayData?: TrickPlayData;
  /** Pre-downloaded intro segments (optional) - downloaded before video starts */
  introSegments?: MediaTimeSegment[];
  /** Pre-downloaded credit segments (optional) - downloaded before video starts */
  creditSegments?: MediaTimeSegment[];
  /** The audio stream index selected for this download */
  audioStreamIndex?: number;
  /** The subtitle stream index selected for this download */
  subtitleStreamIndex?: number;
};
