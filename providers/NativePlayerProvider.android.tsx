import { router } from "expo-router";
import type React from "react";
import { createContext, useContext, useEffect } from "react";
import { useWebSocketSubscribe } from "@/providers/WebSocketProvider";
import {
  type PlayRequest,
  toDirectPlayerQuery,
} from "@/utils/nativePlayer/playRequest";

interface NativePlayerContextValue {
  /**
   * Fetch the item, negotiate the stream and present the native player.
   * Resolves false on Android so callers always use the JS player route.
   */
  presentFromRequest: (req: PlayRequest) => Promise<boolean>;
  isActive: boolean;
}

const DEFAULT_CONTEXT_VALUE: NativePlayerContextValue = {
  presentFromRequest: async () => false,
  isActive: false,
};

const NativePlayerContext = createContext<NativePlayerContextValue>(
  DEFAULT_CONTEXT_VALUE,
);

export const useNativePlayer = (): NativePlayerContextValue =>
  useContext(NativePlayerContext);

/** Routes WS "Play" commands to the JS player route on Android. */
const PlayCommandRouteFallback: React.FC<{
  children: React.ReactNode;
}> = ({ children }) => {
  const subscribe = useWebSocketSubscribe();

  useEffect(
    () =>
      subscribe("Play", (data: any) => {
        if (!data?.ItemIds?.length) return;
        const req: PlayRequest = {
          itemId: data.ItemIds[0],
          audioIndex:
            data.AudioStreamIndex !== undefined
              ? Number(data.AudioStreamIndex)
              : undefined,
          subtitleIndex:
            data.SubtitleStreamIndex !== undefined
              ? Number(data.SubtitleStreamIndex)
              : undefined,
          mediaSourceId: data.MediaSourceId || undefined,
          offline: false,
          playbackPositionTicks:
            data.StartPositionTicks !== undefined
              ? Number(data.StartPositionTicks)
              : undefined,
        };
        router.push(
          `/(auth)/player/direct-player?${toDirectPlayerQuery(req)}` as any,
        );
      }),
    [subscribe],
  );

  return <>{children}</>;
};

/**
 * Lightweight Android implementation of NativePlayerProvider.
 *
 * The native AVPlayer/MPV SwiftUI player only exists on iOS/tvOS, so Android
 * keeps only the no-op context and WebSocket "Play" route fallback without
 * bundling the 1,700-line iOS/tvOS coordinator module graph.
 */
export const NativePlayerProvider: React.FC<{
  children: React.ReactNode;
}> = ({ children }) => (
  <NativePlayerContext.Provider value={DEFAULT_CONTEXT_VALUE}>
    <PlayCommandRouteFallback>{children}</PlayCommandRouteFallback>
  </NativePlayerContext.Provider>
);
