import NetInfo from "@react-native-community/netinfo";
import { atom, useAtom } from "jotai";
import type React from "react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, Platform } from "react-native";
import { getSSID } from "@/modules/wifi-ssid";
import { storage } from "@/utils/mmkv";
import { getPreviousServers } from "@/utils/secureCredentials";

export type PermissionStatus =
  | "granted"
  | "denied"
  | "undetermined"
  | "unavailable";

export interface UseWifiSSIDReturn {
  ssid: string | null;
  connectedToWifi: boolean;
  permissionStatus: PermissionStatus;
  requestPermission: () => Promise<boolean>;
  isLoading: boolean;
}

const WifiSsidContext = createContext<UseWifiSSIDReturn | null>(null);

// WiFi SSID is not available on tvOS, and expo-location isn't needed there.
const Location = Platform.isTV ? null : require("expo-location");

function readAnyLocalNetworkEnabled(): boolean {
  try {
    return getPreviousServers().some((server) =>
      Boolean(server.localNetworkConfig?.enabled),
    );
  } catch {
    return false;
  }
}

/** True when any saved server has local-network WiFi URL switching enabled. */
export const anyLocalNetworkEnabledAtom = atom<boolean>(
  readAnyLocalNetworkEnabled(),
);

function mapLocationStatus(status: number | undefined): PermissionStatus {
  if (!Location) return "unavailable";
  switch (status) {
    case Location.PermissionStatus?.GRANTED:
      return "granted";
    case Location.PermissionStatus?.DENIED:
      return "denied";
    default:
      return "undetermined";
  }
}

interface Props {
  children: ReactNode;
}

/**
 * Single source of truth for the current WiFi SSID and the location permission
 * that gates it. State is shared via context so that granting permission in one
 * place (e.g. the network settings screen) is reflected everywhere else — most
 * importantly ServerUrlProvider, which switches between the local and remote
 * server URLs based on the connected SSID.
 *
 * Gated behind `anyLocalNetworkEnabledAtom` (kept in sync via MMKV listener on
 * `previousServers`) so CoreLocation / SSID queries never run when local
 * network URL switching is unused, and event-driven via NetInfo + AppState
 * instead of a 10s background poll when enabled.
 */
export function WifiSsidProvider({ children }: Props): React.ReactElement {
  const [anyLocalNetworkEnabled, setAnyLocalNetworkEnabled] = useAtom(
    anyLocalNetworkEnabledAtom,
  );
  const [ssid, setSSID] = useState<string | null>(null);
  const [connectedToWifi, setConnectedToWifi] = useState(false);
  const [permissionStatus, setPermissionStatus] = useState<PermissionStatus>(
    Platform.isTV ? "unavailable" : "undetermined",
  );
  const [isLoading, setIsLoading] = useState(
    !Platform.isTV && anyLocalNetworkEnabled,
  );

  // React immediately whenever `updateServerLocalConfig` writes `previousServers`.
  useEffect(() => {
    if (Platform.isTV) return;
    const listener = storage.addOnValueChangedListener((key) => {
      if (key === "previousServers") {
        setAnyLocalNetworkEnabled(readAnyLocalNetworkEnabled());
      }
    });
    return () => listener.remove();
  }, [setAnyLocalNetworkEnabled]);

  // Counts what the phone said about its network, so that a slow answer can't
  // undo something newer.
  const newestRef = useRef(0);
  const fetchSSID = useCallback(async () => {
    if (Platform.isTV) return;
    const sample = ++newestRef.current;
    const result = await getSSID();
    if (sample !== newestRef.current) return;
    setSSID(result.ssid);
    setConnectedToWifi(result.connectedToWifi);
  }, []);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (Platform.isTV || !Location) {
      setPermissionStatus("unavailable");
      return false;
    }

    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      const newStatus = mapLocationStatus(status);
      setPermissionStatus(newStatus);
      if (newStatus === "granted") {
        void fetchSSID();
      }
      return newStatus === "granted";
    } catch {
      setPermissionStatus("unavailable");
      return false;
    }
  }, [fetchSSID]);

  // Check location permission only when local network switching is enabled.
  useEffect(() => {
    if (Platform.isTV || !Location || !anyLocalNetworkEnabled) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    async function initialize() {
      setIsLoading(true);
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (cancelled) return;
        setPermissionStatus(mapLocationStatus(status));
      } catch {
        if (!cancelled) setPermissionStatus("unavailable");
      }
      if (!cancelled) setIsLoading(false);
    }

    initialize();
    return () => {
      cancelled = true;
    };
  }, [anyLocalNetworkEnabled]);

  // Event-driven SSID refresh when enabled and permitted: immediate fetch,
  // NetInfo WiFi transitions, and AppState foreground resume (no 10s poll).
  useEffect(() => {
    if (
      Platform.isTV ||
      !anyLocalNetworkEnabled ||
      permissionStatus !== "granted"
    ) {
      return;
    }

    void fetchSSID();

    const unsubscribeNet = NetInfo.addEventListener((state) => {
      if (state.type === "wifi") {
        void fetchSSID();
      } else {
        newestRef.current++;
        setSSID(null);
        setConnectedToWifi(false);
      }
    });

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void fetchSSID();
      }
    });

    return () => {
      unsubscribeNet();
      appStateSub.remove();
    };
  }, [anyLocalNetworkEnabled, permissionStatus, fetchSSID]);

  const value = useMemo(
    () => ({
      ssid,
      connectedToWifi,
      permissionStatus,
      requestPermission,
      isLoading,
    }),
    [ssid, connectedToWifi, permissionStatus, requestPermission, isLoading],
  );

  return (
    <WifiSsidContext.Provider value={value}>
      {children}
    </WifiSsidContext.Provider>
  );
}

export function useWifiSsid(): UseWifiSSIDReturn {
  const context = useContext(WifiSsidContext);
  if (!context) {
    throw new Error("useWifiSsid must be used within WifiSsidProvider");
  }
  return context;
}
