import NetInfo from "@react-native-community/netinfo";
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
import {
  apiAtom,
  getInflightServerValidation,
  wasServerRecentlyConfirmed,
} from "@/providers/JellyfinProvider";
import {
  customHeadersVersionAtom,
  getJellyfinHeaders,
} from "@/utils/customHeaders";
import { jellyfinProbe } from "@/utils/serverUrl/probes/jellyfin";

interface NetworkStatusContextType {
  isConnected: boolean;
  serverConnected: boolean | null;
  loading: boolean;
  retryCheck: () => Promise<void>;
}

const NetworkStatusContext = createContext<NetworkStatusContextType | null>(
  null,
);

/** Coalesce concurrent `/System/Info/Public` probes per server URL. */
const inflightProbes = new Map<string, Promise<boolean>>();

// Probe the canonical unauthenticated endpoint (/System/Info/Public) instead
// of a HEAD on the server root: subpath reverse proxies, auth-gated web roots
// and HEAD-blocking setups made the root check report the server offline
// while the API worked fine, leaving the home screen empty (#1257).
function checkApiReachable(basePath?: string): Promise<boolean> {
  if (!basePath) return Promise.resolve(false);
  const key = basePath.replace(/\/+$/, "");
  const existing = inflightProbes.get(key);
  if (existing) return existing;

  const probe = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const outcome = await jellyfinProbe(
        basePath,
        controller.signal,
        getJellyfinHeaders(basePath),
      );
      return outcome.status === "ok";
    } finally {
      clearTimeout(timer);
      inflightProbes.delete(key);
    }
  })();
  inflightProbes.set(key, probe);
  return probe;
}

const INFLIGHT_VALIDATION_WAIT_MS = 5_000;

function waitForInflightValidation(
  inflight: Promise<boolean>,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, INFLIGHT_VALIDATION_WAIT_MS);
    inflight.then(
      (ok) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(ok);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(false);
        }
      },
    );
  });
}

export function NetworkStatusProvider({ children }: { children: ReactNode }) {
  const [isConnected, setIsConnected] = useState(true);
  const [serverConnected, setServerConnected] = useState<boolean | null>(true);
  const [loading, setLoading] = useState(false);
  const api = useAtomValue(apiAtom);
  const customHeadersVersion = useAtomValue(customHeadersVersionAtom);
  const queryClient = useQueryClient();
  const wasServerConnected = useRef<boolean | null>(null);
  const lastHeadersVersionRef = useRef(customHeadersVersion);

  const basePath = api?.basePath;
  const basePathRef = useRef(basePath);
  useLayoutEffect(() => {
    basePathRef.current = basePath;
  }, [basePath]);

  const validateConnection = useCallback(
    async (force = false) => {
      if (!basePath) return false;
      // An answer about an address the app has left says nothing about this one
      const setAnswer = (reachable: boolean) => {
        if (basePathRef.current === basePath) setServerConnected(reachable);
      };
      // Skip startup /System/Info/Public when JellyfinProvider just succeeded
      // on a live getCurrentUser within the last 10 seconds.
      if (!force && wasServerRecentlyConfirmed(basePath, 10_000)) {
        setAnswer(true);
        return true;
      }
      // If JellyfinProvider's startup getCurrentUser validation is already in
      // flight for this server, await its outcome instead of firing a duplicate
      // /System/Info/Public probe. If it fails or times out, fall through to
      // checkApiReachable so offline detection is never weakened.
      if (!force) {
        const inflight = getInflightServerValidation(basePath);
        if (inflight) {
          const validated = await waitForInflightValidation(inflight);
          if (validated) {
            setAnswer(true);
            return true;
          }
        }
      }
      const reachable = await checkApiReachable(basePath);
      setAnswer(reachable);
      return reachable;
    },
    [basePath],
  );

  const retryCheck = useCallback(async () => {
    setLoading(true);
    await validateConnection(true);
    setLoading(false);
  }, [validateConnection]);

  useEffect(() => {
    const headersChanged =
      lastHeadersVersionRef.current !== customHeadersVersion;
    lastHeadersVersionRef.current = customHeadersVersion;

    let cancelled = false;
    let listenerFired = false;

    const handleState = async (connected: boolean, force: boolean) => {
      if (cancelled) return;
      setIsConnected(connected);
      if (connected) {
        await validateConnection(force);
      } else {
        setServerConnected(false);
      }
    };

    const unsubscribe = NetInfo.addEventListener((state) => {
      listenerFired = true;
      void handleState(!!state.isConnected, headersChanged);
    });

    // Initial check: skipped if addEventListener already fired synchronously
    // (avoids duplicate /System/Info/Public requests on iOS).
    NetInfo.fetch()
      .then((state) => {
        if (cancelled || listenerFired) return;
        void handleState(!!state.isConnected, headersChanged);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [validateConnection, customHeadersVersion]);

  // Refetch active queries when server becomes reachable
  useEffect(() => {
    if (serverConnected && wasServerConnected.current === false) {
      queryClient.refetchQueries({ type: "active" });
    }
    wasServerConnected.current = serverConnected;
  }, [serverConnected, queryClient]);

  const value = useMemo(
    () => ({ isConnected, serverConnected, loading, retryCheck }),
    [isConnected, serverConnected, loading, retryCheck],
  );

  return (
    <NetworkStatusContext.Provider value={value}>
      {children}
    </NetworkStatusContext.Provider>
  );
}

export function useNetworkStatus(): NetworkStatusContextType {
  const context = useContext(NetworkStatusContext);
  if (!context) {
    throw new Error(
      "useNetworkStatus must be used within NetworkStatusProvider",
    );
  }
  return context;
}
