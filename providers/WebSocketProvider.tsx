import { getSessionApi } from "@jellyfin/sdk/lib/utils/api";
import { useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, type AppStateStatus, Platform } from "react-native";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useNetworkStatus } from "@/providers/NetworkStatusProvider";
import {
  startupReadySessionAtom,
  startupSessionKey,
} from "@/utils/atoms/startupReady";
import { getJellyfinHeaders, hasHeaders } from "@/utils/customHeaders";
import { getOrSetDeviceId } from "@/utils/device";
import { patchActorUserData } from "@/utils/query/actorUserData";
import { FAVORITES_PREFIX } from "@/utils/query/favorites";
import { playbackRefreshQueue } from "@/utils/query/playbackRefresh";
import { WebSocketMessageBus } from "@/utils/websocketMessageBus";

interface WebSocketMessage {
  MessageType: string;
  Data: any;
  // Add other fields as needed
}

interface WebSocketProviderProps {
  children: ReactNode;
}

/**
 * Handler invoked for every message of a given `MessageType`. Receives the
 * message `Data` payload and the full message.
 */
type WebSocketMessageHandler = (data: any, message: WebSocketMessage) => void;

type WebSocketSubscribeFn = (
  messageType: string,
  handler: WebSocketMessageHandler,
) => () => void;

interface WebSocketContextType {
  ws: WebSocket | null;
  isConnected: boolean;
  /**
   * Subscribe to a given message type. The handler is called synchronously for
   * every matching message (no coalescing, unlike `lastMessage`). Returns an
   * unsubscribe function to call on cleanup.
   */
  subscribe: WebSocketSubscribeFn;
  sendMessage: (message: any) => void;
}

const WebSocketContext = createContext<WebSocketContextType | null>(null);
const WebSocketSubscribeContext = createContext<WebSocketSubscribeFn | null>(
  null,
);

const CAPABILITIES_STARTUP_FALLBACK_MS = 6_000;
const WS_STARTUP_FALLBACK_MS = 4_000;

/**
 * Isolated leaf that posts Jellyfin session capabilities after Home settles
 * (`startupReadySessionAtom`, with a 6s fallback on phones; immediate on TV)
 * so capabilities registration never competes with Home Wave-1 queries.
 */
function WebSocketCapabilitiesReporter({
  deviceId,
  isNetworkConnected,
  isSocketConnected,
}: {
  deviceId: string;
  isNetworkConnected: boolean;
  isSocketConnected: boolean;
}) {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const startupReady = useAtomValue(startupReadySessionAtom);
  const sessionKey = startupSessionKey(api?.basePath, user?.Id);
  const postedRef = useRef<string | null>(null);

  // A server that restarted has forgotten what this phone can do. Its socket
  // dropped too, so every socket after the first one posts again.
  const socketRef = useRef({ connected: false, hadOne: false });
  if (socketRef.current.connected !== isSocketConnected) {
    if (isSocketConnected && socketRef.current.hadOne) postedRef.current = null;
    socketRef.current = {
      connected: isSocketConnected,
      hadOne: socketRef.current.hadOne || isSocketConnected,
    };
  }

  useEffect(() => {
    if (!deviceId || !api?.accessToken || !isNetworkConnected) {
      return;
    }
    const postKey = `${api.basePath}:${api.accessToken}:${deviceId}`;
    if (postedRef.current === postKey) return;

    const post = () => {
      if (postedRef.current === postKey) return;
      postedRef.current = postKey;
      void getSessionApi(api)
        .postFullCapabilities({
          clientCapabilitiesDto: {
            PlayableMediaTypes: ["Audio", "Video"],
            // Union of what the JS player (hooks/useWebsockets.ts) and the
            // native player (providers/NativePlayerProvider.tsx) handle.
            SupportedCommands: [
              "Play",
              "PlayState",
              "DisplayMessage",
              "SetAudioStreamIndex",
              "SetSubtitleStreamIndex",
              "VolumeUp",
              "VolumeDown",
              "ToggleMute",
              "SetVolume",
            ],
            SupportsMediaControl: true,
            SupportsPersistentIdentifier: true,
          },
        })
        .catch(() => {
          // Silently fail - expected when offline or server unreachable
          if (postedRef.current === postKey) postedRef.current = null;
        });
    };

    if (Platform.isTV || (sessionKey && startupReady === sessionKey)) {
      post();
      return;
    }

    const timer = setTimeout(post, CAPABILITIES_STARTUP_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [
    api,
    deviceId,
    isNetworkConnected,
    isSocketConnected,
    sessionKey,
    startupReady,
  ]);

  return null;
}

/** React Native's WebSocket constructor, which also takes request headers. */
type RNWebSocketConstructor = new (
  url: string,
  protocols: string[] | string | undefined,
  options: { headers: Record<string, string> },
) => WebSocket;

export const WebSocketProvider = ({ children }: WebSocketProviderProps) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const startupReady = useAtomValue(startupReadySessionAtom);
  const sessionKey = startupSessionKey(api?.basePath, user?.Id);
  const [fallbackReadySession, setFallbackReadySession] = useState<
    string | null
  >(null);
  const wsStartupReady =
    Platform.isTV ||
    !sessionKey ||
    startupReady === sessionKey ||
    fallbackReadySession === sessionKey;
  const { isConnected: isNetworkConnected } = useNetworkStatus();
  const [ws, setWs] = useState<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const queryClient = useQueryClient();
  const refreshQueue = playbackRefreshQueue(queryClient);
  const deviceId = useMemo(() => {
    return getOrSetDeviceId();
  }, []);
  const reconnectAttemptsRef = useRef(0);
  // Handle for the onerror backoff timer. Tracked so a reconnect triggered by
  // another path (foreground, network reconnect, effect re-run) can cancel a
  // pending one — an untracked timer would later open a second socket.
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  // The connection the app wants to have. Letting go of it first is what sets
  // our own closing apart from the server's.
  const wantedSocketRef = useRef<WebSocket | null>(null);
  const closeSocket = useCallback((socket: WebSocket | null) => {
    if (wantedSocketRef.current === socket) wantedSocketRef.current = null;
    socket?.close();
  }, []);

  // Pub/sub registry: messageType -> set of handlers. Stored in a ref so
  // subscribing/dispatching never triggers a re-render.
  const bus = useRef(
    new WebSocketMessageBus<WebSocketMessage>((error) => {
      console.error("Error handling WebSocket message", error);
    }),
  );
  const subscribe = useCallback(
    (messageType: string, handler: WebSocketMessageHandler) =>
      bus.current.subscribe(messageType, (message) =>
        handler(message.Data, message),
      ),
    [],
  );
  const dispatchMessage = useCallback((message: WebSocketMessage) => {
    bus.current.dispatch(message);
  }, []);

  const connectWebSocket = useCallback(() => {
    // Cancel any reconnect queued by a previous onerror before opening a new
    // socket, so we never end up with two live sockets — each would double the
    // message fan-out and double-invalidate queries.
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    if (!deviceId || !api?.accessToken || !isNetworkConnected) {
      return;
    }

    const protocol = api.basePath.includes("https") ? "wss" : "ws";
    const url = `${protocol}://${api.basePath
      .replace("https://", "")
      .replace("http://", "")}/socket?ApiKey=${
      api.accessToken
    }&deviceId=${deviceId}`;

    // React Native's WebSocket takes request headers as a third argument (the
    // DOM typings don't know about it), so a server behind an access gateway
    // can complete the upgrade handshake.
    const customHeaders = getJellyfinHeaders(api.basePath);
    const newWebSocket = hasHeaders(customHeaders)
      ? new (WebSocket as unknown as RNWebSocketConstructor)(url, undefined, {
          headers: customHeaders,
        })
      : new WebSocket(url);
    wantedSocketRef.current = newWebSocket;
    let keepAliveInterval: ReturnType<typeof setInterval> | null = null;

    const maxReconnectAttempts = 5;
    const reconnectDelay = 10000;

    newWebSocket.onopen = () => {
      setIsConnected(true);
      reconnectAttemptsRef.current = 0;
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      keepAliveInterval = setInterval(() => {
        if (newWebSocket.readyState === WebSocket.OPEN) {
          newWebSocket.send(JSON.stringify({ MessageType: "KeepAlive" }));
        }
      }, 30000);
    };

    const reconnectLater = () => {
      // An error is followed by a close, which is the same failure.
      if (wantedSocketRef.current !== newWebSocket) return;
      wantedSocketRef.current = null;

      // Replace any still-pending reconnect so only one is ever queued; the
      // previously untracked handle could leak and open a second socket.
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (reconnectAttemptsRef.current < maxReconnectAttempts) {
        reconnectAttemptsRef.current++;
        reconnectTimeoutRef.current = setTimeout(() => {
          reconnectTimeoutRef.current = null;
          connectWebSocket();
        }, reconnectDelay);
      }
    };

    newWebSocket.onerror = () => {
      // Don't log errors - this is expected when offline or server unreachable
      setIsConnected(false);
      reconnectLater();
    };

    newWebSocket.onclose = () => {
      if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
      }
      setIsConnected(false);
      reconnectLater();
    };
    newWebSocket.onmessage = (e) => {
      try {
        const message = JSON.parse(e.data);
        // Pub/sub: deliver to every subscriber without coalescing.
        dispatchMessage(message);
      } catch (error) {
        console.error("Error parsing WebSocket message:", error);
      }
    };
    setWs(newWebSocket);

    return () => {
      if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      closeSocket(newWebSocket);
    };
  }, [api, deviceId, isNetworkConnected, dispatchMessage, closeSocket]);

  const handleLibraryChanged = useCallback(
    (data: any) => {
      // Jellyfin sends LibraryChanged when a scan adds/updates/removes items.
      // Only refresh when something actually changed in the item set.
      const hasChanges =
        (data?.ItemsAdded?.length ?? 0) > 0 ||
        (data?.ItemsRemoved?.length ?? 0) > 0 ||
        (data?.ItemsUpdated?.length ?? 0) > 0 ||
        (data?.FoldersAddedTo?.length ?? 0) > 0 ||
        (data?.FoldersRemovedFrom?.length ?? 0) > 0;

      if (!hasChanges) {
        return;
      }

      queryClient.invalidateQueries({
        queryKey: ["actor", "movies"],
        refetchType: "none",
      });
      refreshQueue.libraryChanged();
    },
    [refreshQueue, queryClient],
  );

  const handleUserDataChanged = useCallback(
    (data: any) => {
      if (!((data?.UserDataList?.length ?? 0) > 0)) return;
      // Actor catalogs may stay fresh for a minute. Apply the server's user
      // data to matching cached cards immediately without refetching them.
      for (const [key, items] of queryClient.getQueriesData({
        queryKey: ["actor", "movies"],
      })) {
        if (typeof data?.UserId === "string" && key[4] !== data.UserId)
          continue;
        const next = patchActorUserData(items, data.UserDataList);
        if (next !== items) queryClient.setQueryData(key, next);
      }

      // Keep Watchlist fresh across devices even with longer staleTime.
      const favoriteChanged = data.UserDataList.some(
        (entry: { IsFavorite?: boolean }) => entry?.IsFavorite !== undefined,
      );
      if (favoriteChanged) {
        void queryClient.invalidateQueries({ queryKey: FAVORITES_PREFIX });
      }

      // Retain every affected item, including updates from other clients.
      // Remote play/pause/stop dispatch above continues immediately.
      const ids = data.UserDataList.map(
        (entry: { ItemId?: string }) => entry.ItemId,
      ).filter(
        (id: unknown): id is string => typeof id === "string" && id.length > 0,
      );
      refreshQueue.userDataChanged(ids);
    },
    [refreshQueue, queryClient],
  );

  // Refresh library-dependent queries when the server reports a change.
  useEffect(
    () => subscribe("LibraryChanged", handleLibraryChanged),
    [subscribe, handleLibraryChanged],
  );

  // Refresh "Continue Watching" / "Next Up" when playback state changes.
  useEffect(
    () => subscribe("UserDataChanged", handleUserDataChanged),
    [subscribe, handleUserDataChanged],
  );

  useEffect(() => {
    return () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
    };
  }, []);

  // The server-initiated "Play me this item" command is handled by
  // NativePlayerProvider (mounted below this provider): it presents the
  // native player when active, and falls back to the JS player route.

  // On phones, defer initial WebSocket handshake until Home paints
  // (`startupReadySessionAtom === sessionKey`, with a 4s fallback) so WS TLS
  // upgrade and message dispatch never compete with home-cold.
  useEffect(() => {
    if (wsStartupReady || !sessionKey) return;
    const timer = setTimeout(() => {
      setFallbackReadySession(sessionKey);
    }, WS_STARTUP_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [wsStartupReady, sessionKey]);

  useEffect(() => {
    if (!wsStartupReady) return;
    const cleanup = connectWebSocket();
    return cleanup;
  }, [wsStartupReady, connectWebSocket]);

  useEffect(() => {
    const handleAppStateChange = (state: AppStateStatus) => {
      if (state === "background" || state === "inactive") {
        console.log("App moving to background, closing WebSocket...");
        closeSocket(ws);
      } else if (state === "active" && wsStartupReady) {
        console.log("App coming to foreground, reconnecting WebSocket...");
        connectWebSocket();
      }
    };

    const subscription = AppState.addEventListener(
      "change",
      handleAppStateChange,
    );

    return () => {
      subscription.remove();
      closeSocket(ws);
    };
  }, [ws, wsStartupReady, connectWebSocket, closeSocket]);
  const sendMessage = useCallback(
    (message: any) => {
      if (ws && isConnected) {
        ws.send(JSON.stringify(message));
      }
      // Silently fail when not connected - expected when offline
    },
    [ws, isConnected],
  );
  const value = useMemo(
    () => ({ ws, isConnected, subscribe, sendMessage }),
    [ws, isConnected, subscribe, sendMessage],
  );
  return (
    <WebSocketSubscribeContext.Provider value={subscribe}>
      <WebSocketContext.Provider value={value}>
        <WebSocketCapabilitiesReporter
          deviceId={deviceId}
          isNetworkConnected={isNetworkConnected}
          isSocketConnected={isConnected}
        />
        {children}
      </WebSocketContext.Provider>
    </WebSocketSubscribeContext.Provider>
  );
};

export const useWebSocketContext = (): WebSocketContextType => {
  const context = useContext(WebSocketContext);
  if (!context) {
    throw new Error(
      "useWebSocketContext must be used within a WebSocketProvider",
    );
  }
  return context;
};

/** Permanently stable subscribe function; never re-renders on ws/isConnected changes. */
export const useWebSocketSubscribe = (): WebSocketSubscribeFn => {
  const subscribe = useContext(WebSocketSubscribeContext);
  if (!subscribe) {
    throw new Error(
      "useWebSocketSubscribe must be used within a WebSocketProvider",
    );
  }
  return subscribe;
};

/** Stable subscription; commands always see the most recently committed handler. */
export function useWebSocketMessage(
  messageType: string,
  handler: WebSocketMessageHandler,
) {
  const subscribe = useWebSocketSubscribe();
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  }, [handler]);
  useEffect(
    () =>
      subscribe(messageType, (data, message) => latest.current(data, message)),
    [messageType, subscribe],
  );
}
