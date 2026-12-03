/**
 * Settings → Help → "Official user guide": the WeaselPlex phone guide on theweasel.tv, opened
 * already signed in, the way WeaselPlex TV opens its guide (TV `leanback/settings/UserGuide.kt`).
 *
 * The guide is members-only and the in-app browser has no website session, so the app first asks
 * the website for a one-time link with the profile's own Jellyfin token
 * (`POST /api/v1/weaselplex/tv/guide-link`, weaseltv-platform `lib/server/weaselplex-guide-pass.ts`).
 * Opening that link (`/api/guide-open?code=…`, valid once, for 120 s) gives the browser a guide
 * pass and redirects to the guide. The phone asks for the mobile guide with `{"guide":"mobile"}`
 * and uses the link only when the answer says `"guide":"mobile"`: a website that doesn't know the
 * mobile guide yet would land the reader on the TV guide. Without a usable link (offline, timeout,
 * kid profile, another server, an older website) the guide's own address opens and the website
 * asks for a sign-in. The token and the link are never logged or shown.
 */

export const WEASELPLEX_WEBSITE_URL = "https://theweasel.tv";
/** The phone guide's own address: members sign in there when no link can be had. */
export const USER_GUIDE_URL = `${WEASELPLEX_WEBSITE_URL}/weaselplex/guide/mobile/`;
export const GUIDE_LINK_PATH = "/api/v1/weaselplex/tv/guide-link";
const GUIDE_OPEN_PREFIX = "/api/guide-open?";
const GUIDE_NAME = "mobile";
export const GUIDE_LINK_TIMEOUT_MS = 5_000;

type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; text: () => Promise<string> }>;

export interface GuideLinkOptions {
  fetch: FetchLike;
  /** `X-WeaselPlex-Client` (audit only), eg `ios-phone/1.41`. */
  clientHeader: string;
  timeoutMs?: number;
  baseUrl?: string;
}

/**
 * The full one-time link to the phone guide for [accessToken]'s account, or null when the website
 * gives none (any error, refusal, timeout, or a link that isn't for the mobile guide).
 */
export async function signedInGuideLink(
  accessToken: string | null | undefined,
  options: GuideLinkOptions,
): Promise<string | null> {
  if (!accessToken) return null;
  const base = (options.baseUrl ?? WEASELPLEX_WEBSITE_URL).replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? GUIDE_LINK_TIMEOUT_MS,
  );
  try {
    const response = await options.fetch(`${base}${GUIDE_LINK_PATH}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-WeaselPlex-Client": options.clientHeader,
      },
      body: JSON.stringify({ guide: GUIDE_NAME }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const json = JSON.parse(await response.text()) as {
      path?: unknown;
      guide?: unknown;
    };
    if (json?.guide !== GUIDE_NAME) return null;
    if (typeof json.path !== "string") return null;
    if (!json.path.startsWith(GUIDE_OPEN_PREFIX)) return null;
    return `${base}${json.path}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The address to open: the signed-in link when there is one, else the guide's own address. */
export async function userGuideAddress(
  accessToken: string | null | undefined,
  options: GuideLinkOptions,
): Promise<string> {
  return (await signedInGuideLink(accessToken, options)) ?? USER_GUIDE_URL;
}
