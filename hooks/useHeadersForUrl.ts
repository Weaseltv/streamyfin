import { atom, useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { useMemo } from "react";
import { apiAtom } from "@/providers/JellyfinProvider";
import { effectiveSettingsAtom } from "@/utils/atoms/settings";
import {
  customHeadersVersionAtom,
  getHeadersForUrl,
  INTEGRATION_CONFIG_KEY_PREFIX,
  type IntegrationKey,
} from "@/utils/customHeaders";
import { storage } from "@/utils/mmkv";
import { getPreviousServers } from "@/utils/secureCredentials";

const INTEGRATION_KEYS: readonly IntegrationKey[] = [
  "jellyseerr",
  "streamystats",
  "marlin",
];

/**
 * Checks MMKV metadata only (zero SecureStore/Keychain IPC) to determine
 * whether ANY saved server or integration has at least one enabled custom
 * header configured.
 *
 * Integrations configured with `source: "jellyfin"` inherit headers from the
 * active Jellyfin server, which only produces headers if a saved server has
 * enabled `customHeaders` (already checked in the first pass).
 */
function computeHasAnyCustomHeaders(): boolean {
  const servers = getPreviousServers();
  if (
    servers.some((server) =>
      (server.customHeaders ?? []).some(
        (header) => header.enabled && header.key.trim().length > 0,
      ),
    )
  ) {
    return true;
  }

  for (const key of INTEGRATION_KEYS) {
    const raw = storage.getString(`${INTEGRATION_CONFIG_KEY_PREFIX}${key}`);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as {
        source?: string;
        customHeaders?: Array<{ enabled?: boolean; key?: string }>;
      };
      if (
        parsed.source === "custom" &&
        Array.isArray(parsed.customHeaders) &&
        parsed.customHeaders.some(
          (header) =>
            header.enabled &&
            typeof header.key === "string" &&
            header.key.trim().length > 0,
        )
      ) {
        return true;
      }
    } catch {
      // Ignore malformed stored JSON.
    }
  }

  return false;
}

/**
 * True only when at least one server or integration has custom proxy headers
 * enabled. Re-evaluated automatically whenever `customHeadersVersionAtom` bumps.
 */
export const hasAnyCustomHeadersAtom = atom((get) => {
  get(customHeadersVersionAtom);
  return computeHasAnyCustomHeaders();
});

// Every image in the app runs this hook, so it subscribes to the one setting it
// needs rather than to all of them through useSettings().
const jellyseerrServerUrlAtom = selectAtom(
  effectiveSettingsAtom,
  (settings) => settings.jellyseerrServerUrl,
);

/**
 * Derived header resolution context. Because Jotai tracks atom reads
 * dynamically per evaluation, when `hasAnyCustomHeadersAtom` is `false` (the
 * common case for standard media servers), this atom returns `null` WITHOUT
 * subscribing to `apiAtom` or `jellyseerrServerUrlAtom` — eliminating 3 atom
 * subscriptions and URL matching on every `<ServerImage>`.
 */
const headerContextAtom = atom((get) => {
  if (!get(hasAnyCustomHeadersAtom)) {
    return null;
  }
  const version = get(customHeadersVersionAtom);
  const api = get(apiAtom);
  const jellyseerrBaseUrl = get(jellyseerrServerUrlAtom);
  return {
    version,
    jellyfinBaseUrl: api?.basePath,
    jellyseerrBaseUrl,
  };
});

/**
 * Custom proxy auth headers for a URL, picked by the server it belongs to:
 * the Jellyfin server, the Jellyseerr server, or nothing at all for a public
 * host such as TMDB.
 *
 * Returns `undefined` when no headers apply, so a source can be left untouched.
 */
export function useHeadersForUrl(
  uri?: string | null,
): Record<string, string> | undefined {
  const headerContext = useAtomValue(headerContextAtom);

  return useMemo(() => {
    if (!headerContext || !uri) return undefined;
    return getHeadersForUrl(uri, {
      jellyfinBaseUrl: headerContext.jellyfinBaseUrl,
      jellyseerrBaseUrl: headerContext.jellyseerrBaseUrl,
    });
  }, [uri, headerContext]);
}
