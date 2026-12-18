import type { Api } from "@jellyfin/sdk";
import type {
  SessionInfoDto,
  UserDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getSessionApi } from "@jellyfin/sdk/lib/utils/api/session-api";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useAtomValue } from "jotai";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";

export interface useSessionsProps {
  refetchInterval?: number;
  activeWithinSeconds?: number;
}

const SESSIONS_STALE_TIME_MS = 4_000;

/**
 * Shared query options for `useSessions` and `NeonHeader`'s `onPressIn`
 * intent prefetch so both target the exact same cache key and freshness window.
 */
export function sessionsQueryOptions(
  api: Api | null | undefined,
  user: UserDto | null | undefined,
  activeWithinSeconds = 360,
) {
  return queryOptions({
    queryKey: ["sessions", user?.Id] as const,
    queryFn: async ({ signal }): Promise<SessionInfoDto[]> => {
      if (!api || !user?.Id) {
        return [];
      }
      const response = await getSessionApi(api).getSessions(
        user.Policy?.IsAdministrator
          ? { activeWithinSeconds }
          : { activeWithinSeconds, controllableByUserId: user.Id },
        { signal },
      );

      return response.data
        .filter((s) => s.NowPlayingItem)
        .sort((a, b) =>
          (b.NowPlayingItem?.Name ?? "").localeCompare(
            a.NowPlayingItem?.Name ?? "",
          ),
        );
    },
    enabled: !!api && !!user?.Id,
    staleTime: SESSIONS_STALE_TIME_MS,
  });
}

/**
 * Sessions that are playing something, for the Sessions screen.
 *
 * Admins see every active session. Everyone else sees the sessions the server
 * lets them control (their own account's other devices, or more if an admin
 * granted "allow remote control of other users"), so a regular user can pause
 * or stop their TV from their phone.
 */
export const useSessions = ({
  refetchInterval = 5 * 1000,
  activeWithinSeconds = 360,
}: useSessionsProps = {}) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const isFocused = useIsFocused();

  const { data, isLoading } = useQuery({
    ...sessionsQueryOptions(api, user, activeWithinSeconds),
    refetchInterval: isFocused ? refetchInterval : false,
  });

  return { sessions: data, isLoading };
};

export interface useRemoteSessionsProps extends Partial<useSessionsProps> {
  /** Poll only while true, eg while the chooser is open. */
  enabled?: boolean;
}

/**
 * Devices the current user can "Play On".
 *
 * The server only lists sessions that advertise media control, currently have
 * a web socket open, and that this user is allowed to control. This device is
 * excluded, as are clients that cannot be driven remotely.
 */
export const useAllSessions = ({
  refetchInterval = 5 * 1000,
  activeWithinSeconds = 360,
  enabled = true,
}: useRemoteSessionsProps = {}) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);

  const { data, isLoading } = useQuery({
    queryKey: ["remoteSessions", user?.Id],
    queryFn: async ({ signal }): Promise<SessionInfoDto[]> => {
      if (!api || !user?.Id) {
        return [];
      }
      const response = await getSessionApi(api).getSessions(
        {
          activeWithinSeconds,
          controllableByUserId: user.Id,
        },
        { signal },
      );
      const ownDeviceId = api.deviceInfo?.id;
      return response.data
        .filter((s) => s.SupportsRemoteControl && s.DeviceId !== ownDeviceId)
        .sort((a, b) => (a.DeviceName ?? "").localeCompare(b.DeviceName ?? ""));
    },
    enabled: enabled && !!api && !!user?.Id,
    staleTime: SESSIONS_STALE_TIME_MS,
    refetchInterval: enabled ? refetchInterval : false,
  });

  return { sessions: data, isLoading };
};
