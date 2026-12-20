/**
 * The icon vocabulary for native headers.
 *
 * Headers used to mix Feather (thin, geometric, uniform stroke) with Ionicons
 * (, heavier, optical-size tuned), sometimes in the same row — which is
 * why six icons side by side never looked like a set.
 *
 * `SymbolView` resolves one name per platform to that platform's own icon
 * system: SF Symbols on iOS, Material Symbols on Android. Each is internally
 * consistent by construction, and the iOS side matches the SF Symbols the tab
 * bar already uses. The Android font ships bundled with `expo-symbols`, so
 * nothing is fetched at runtime and offline mode is unaffected.
 *
 * Deployment target is iOS 16.4, so every SF Symbol here must exist in iOS 16
 * or earlier — a symbol added later renders as a blank box on older devices.
 */

import { Feather } from "@expo/vector-icons";
import type { SymbolView as SymbolViewComponent } from "expo-symbols";
import { memo } from "react";
import { type ColorValue, Platform, Text as RNText } from "react-native";
import { HEADER_ICON_SIZE } from "./HeaderButton";

const IS_ANDROID = Platform.OS === "android";

/**
 * Embedded natively via `app.json` (`expo-font` `android.fonts`) so Android
 * renders Material Symbols synchronously on Frame 1 without loading `expo-symbols`,
 * parsing its 109 KB `symbols.json`, or running `useEffect(Font.loadAsync)` on
 * every mount.
 */
const ANDROID_FONT_FAMILY = "MaterialSymbols_400Regular";

const SymbolView: typeof SymbolViewComponent | null = IS_ANDROID
  ? null
  : (require("expo-symbols") as typeof import("expo-symbols")).SymbolView;

/**
 * Names are semantic rather than visual, so swapping a glyph is a one-line
 * change here instead of a hunt through call sites. Pairs ending in a past
 * tense (`favorited`, `watchlisted`, `played`) are the "on" state of a toggle.
 */
const HEADER_ICONS = {
  // No `ios` entry on purpose: the cast mark is Google's, so SF Symbols has no
  // equivalent, and every near-miss reads as something else — `airplayvideo` is
  // AirPlay, a different thing. iOS falls back to the Feather glyph below;
  // Android has the real mark in Material Symbols.
  // Sessions and Play on device use it (owner, 2026-10-16): both send to
  // another screen through Sessions.
  sessions: { android: "cast" },
  settings: { ios: "gearshape", android: "settings" },
  // `downloaded` is the filled counterpart of `downloads`, not a checkmark —
  // the state being shown is "this is downloaded", and a tick reads as "done"
  // (a finished transfer) rather than as a property of the item.
  downloads: { ios: "arrow.down.circle", android: "download" },
  downloaded: {
    ios: "arrow.down.circle.fill",
    android: "download_for_offline",
  },
  queued: { ios: "hourglass", android: "hourglass" },
  remoteSession: { android: "cast" },
  played: { ios: "checkmark.circle.fill", android: "check_circle" },
  unplayed: { ios: "checkmark.circle", android: "check_circle" },
  favorited: { ios: "heart.fill", android: "favorite" },
  favorite: { ios: "heart", android: "favorite_border" },
  watchlisted: { ios: "bookmark.fill", android: "bookmark" },
  watchlist: { ios: "bookmark", android: "bookmark_border" },
  more: { ios: "ellipsis", android: "more_horiz" },
  add: { ios: "plus", android: "add" },
  edit: { ios: "pencil", android: "edit" },
  delete: { ios: "trash", android: "delete" },
  trailer: { ios: "film", android: "movie" },
  back: { ios: "chevron.backward", android: "chevron_backward" },
} as const;

export type HeaderIconName = keyof typeof HEADER_ICONS;

/** Verified Unicode codepoints from `expo-symbols/build/android/symbols.json`. */
const ANDROID_GLYPHS: Record<HeaderIconName, string> = {
  sessions: "\ue307",
  settings: "\ue8b8",
  downloads: "\uf090",
  downloaded: "\uf000",
  queued: "\uebff",
  remoteSession: "\ue307",
  played: "\ue86c",
  unplayed: "\ue86c",
  favorited: "\ue87d",
  favorite: "\ue87e",
  watchlisted: "\ue866",
  watchlist: "\ue867",
  more: "\ue5d3",
  add: "\ue145",
  edit: "\ue3c9",
  delete: "\ue872",
  trailer: "\ue02c",
  back: "\uf46b",
};

/**
 * Glyphs for entries above that omit a platform, drawn from Feather instead.
 *
 * `SymbolView` renders `fallback` whenever the current platform has no name, so
 * this covers the gaps rather than forcing a bad symbol match. Keep it as short
 * as possible — it is the one place a header steps outside the platform's own
 * icon system.
 */
const FALLBACK_GLYPHS: Partial<
  Record<HeaderIconName, keyof typeof Feather.glyphMap>
> = {
  sessions: "cast",
  remoteSession: "cast",
};

interface Props {
  name: HeaderIconName;
  /** Defaults to white; pass a colour to signal a toggle's "on" state. */
  tintColor?: ColorValue;
  /** Only override for icons rendered outside a header. */
  size?: number;
}

export const HeaderIcon: React.FC<Props> = memo(function HeaderIcon({
  name,
  tintColor = "white",
  size = HEADER_ICON_SIZE,
}) {
  if (IS_ANDROID) {
    return (
      <RNText
        allowFontScaling={false}
        style={{
          fontFamily: ANDROID_FONT_FAMILY,
          fontSize: size,
          lineHeight: size,
          color: tintColor,
          includeFontPadding: false,
          textAlign: "center",
        }}
      >
        {ANDROID_GLYPHS[name]}
      </RNText>
    );
  }

  const fallbackGlyph = FALLBACK_GLYPHS[name];
  if (!SymbolView) {
    return fallbackGlyph ? (
      <Feather name={fallbackGlyph} size={size} color={tintColor} />
    ) : null;
  }

  return (
    <SymbolView
      name={HEADER_ICONS[name]}
      size={size}
      tintColor={tintColor}
      resizeMode='scaleAspectFit'
      fallback={
        fallbackGlyph ? (
          <Feather name={fallbackGlyph} size={size} color={tintColor} />
        ) : undefined
      }
    />
  );
});
