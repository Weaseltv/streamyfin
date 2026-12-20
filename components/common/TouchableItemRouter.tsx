import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  ItemFields,
  UserDto,
} from "@jellyfin/sdk/lib/generated-client/models";
import {
  onlineManager,
  type QueryClient,
  useQueryClient,
} from "@tanstack/react-query";
import { useStore } from "jotai";
import {
  memo,
  type PropsWithChildren,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  Dimensions,
  type GestureResponderEvent,
  Platform,
  Pressable,
  type PressableProps,
  type TouchableOpacityProps,
} from "react-native";
import useRouter from "@/hooks/useAppRouter";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { seasonIndexAtom } from "@/utils/atoms/seasonIndex";
import { startupSessionKey } from "@/utils/atoms/startupReady";
import { storage } from "@/utils/mmkv";
import { markNavTap } from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import {
  DETAIL_ITEM_FIELDS,
  itemDetailQueryKey,
} from "@/utils/query/reusableItemMetadata";
import { holdTappedCard } from "@/utils/tappedCard";
import { titlePageArtworkUris } from "@/utils/titlePageArtwork";
import { useRequestItemActions } from "./ItemActionSheetHost";
import { prefetchServerImage } from "./ServerImage";

const KID_TITLE_FIELDS: ItemFields[] = ["Overview"];
const COLD_ARTWORK_DEFER_MS = 60;
const PREFETCH_TOUCH_DELAY_MS = 50;
const PREFETCH_TOUCH_SLOP_SQ = 8 * 8;
const DEFAULT_PRESSED_STYLE = { opacity: 0.2 } as const;

function isPrimaryQueryCached(
  queryClient: QueryClient,
  api: Api,
  user: UserDto | null | undefined,
  item: BaseItemDto,
): boolean {
  if (!item.Id || !user?.Id) return false;
  if (user.Policy?.MaxParentalRating != null) {
    const scope = startupSessionKey(api.basePath, user.Id);
    if (!scope) return false;
    return (
      queryClient.getQueryData(
        itemDetailQueryKey(item.Id, KID_TITLE_FIELDS, scope),
      ) !== undefined
    );
  }
  if (item.Type === "Series") {
    return (
      queryClient.getQueryData(["series", item.Id, false, 0]) !== undefined
    );
  }
  if (item.Type === "Movie" || item.Type === "Episode") {
    return (
      queryClient.getQueryData(
        itemDetailQueryKey(item.Id, DETAIL_ITEM_FIELDS),
      ) !== undefined
    );
  }
  return false;
}

interface Props extends TouchableOpacityProps {
  item: BaseItemDto;
}

export const itemRouter = (item: BaseItemDto, from: string) => {
  if ("CollectionType" in item && item.CollectionType === "livetv") {
    return `/(auth)/(tabs)/${from}/livetv`;
  }

  if (item.Type === "Series") {
    return `/(auth)/(tabs)/${from}/series/${item.Id}`;
  }

  // A season opens its series at that season
  if (item.Type === "Season" && item.SeriesId) {
    return `/(auth)/(tabs)/${from}/series/${item.SeriesId}?seasonIndex=${item.IndexNumber ?? ""}`;
  }

  if (item.Type === "Person") {
    return `/(auth)/(tabs)/${from}/persons/${item.Id}`;
  }

  if (item.Type === "BoxSet") {
    return `/(auth)/(tabs)/${from}/collections/${item.Id}`;
  }

  if (item.Type === "UserView") {
    return `/(auth)/(tabs)/${from}/collections/${item.Id}`;
  }

  if (item.Type === "CollectionFolder") {
    return `/(auth)/(tabs)/(libraries)/${item.Id}`;
  }

  if (item.Type === "Playlist") {
    return `/(auth)/(tabs)/(libraries)/${item.Id}`;
  }

  return `/(auth)/(tabs)/${from}/items/page?id=${item.Id}`;
};

export const getItemNavigation = (item: BaseItemDto, _from: string) => {
  if ("CollectionType" in item && item.CollectionType === "livetv") {
    return {
      pathname: "/livetv" as const,
    };
  }

  if (item.Type === "Series") {
    return {
      pathname: "/series/[id]" as const,
      params: { id: item.Id! },
    };
  }

  // A season opens its series at that season
  if (item.Type === "Season" && item.SeriesId) {
    return {
      pathname: "/series/[id]" as const,
      params: {
        id: item.SeriesId,
        seasonIndex: String(item.IndexNumber ?? ""),
        ...(item.Id && { seasonId: item.Id }),
      },
    };
  }

  if (item.Type === "Person") {
    return {
      pathname: "/persons/[personId]" as const,
      params: { personId: item.Id! },
    };
  }

  if (item.Type === "BoxSet" || item.Type === "UserView") {
    return {
      pathname: "/collections/[collectionId]" as const,
      params: { collectionId: item.Id! },
    };
  }

  if (item.Type === "CollectionFolder") {
    return {
      pathname: "/[libraryId]" as const,
      params: { libraryId: item.Id! },
    };
  }

  // A playlist opens as a grid of what it holds, like a library
  if (item.Type === "Playlist") {
    return {
      pathname: "/[libraryId]" as const,
      params: { libraryId: item.Id! },
    };
  }

  // Default case - items page
  return {
    pathname: "/items/page" as const,
    params: { id: item.Id! },
  };
};

export const TouchableItemRouter: React.FC<PropsWithChildren<Props>> = memo(
  function TouchableItemRouter({
    item,
    children,
    activeOpacity,
    delayPressIn = 150,
    delayPressOut: _delayPressOut,
    touchSoundDisabled,
    onLongPress,
    onPress: _onPress,
    style,
    ...props
  }) {
    const router = useRouter();
    const isOffline = useOfflineMode();
    const requestActions = useRequestItemActions();
    const from = useItemNavigationOrigin();
    const queryClient = useQueryClient();
    // Read when pressed: a card must not re-render for the session's sake
    const store = useStore();

    const touchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const touchOriginRef = useRef<{ x: number; y: number } | null>(null);
    const prefetchedOnTouchRef = useRef(false);

    const clearTouchTimer = useCallback(() => {
      if (touchTimerRef.current !== null) {
        clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
      }
      touchOriginRef.current = null;
    }, []);

    useEffect(() => {
      prefetchedOnTouchRef.current = false;
      return clearTouchTimer;
    }, [clearTouchTimer, item.Id]);

    const runPrefetch = useCallback(() => {
      if (isOffline || Platform.isTV || !onlineManager.isOnline()) return;
      const api = store.get(apiAtom);
      const user = store.get(userAtom);
      if (!api || !user?.Id) return;
      let rememberedSeasonIndex: number | undefined;
      if (item.Type === "Series" && item.Id) {
        const raw = store.get(seasonIndexAtom)?.[item.Id];
        if (raw !== null && raw !== undefined && raw !== "") {
          const parsed = Number(raw);
          if (!Number.isNaN(parsed)) rememberedSeasonIndex = parsed;
        }
      }
      void prefetchItemRoute(queryClient, api, user, item, {
        isOffline: false,
        isTV: false,
        rememberedSeasonIndex,
        screenWidth: Dimensions.get("window").width,
        storage,
      });
    }, [isOffline, item, queryClient, store]);

    const handleTouchStart = useCallback(
      (event: GestureResponderEvent) => {
        clearTouchTimer();
        prefetchedOnTouchRef.current = false;
        if (isOffline || Platform.isTV || !onlineManager.isOnline()) return;
        const { pageX, pageY } = event.nativeEvent;
        touchOriginRef.current = { x: pageX, y: pageY };
        // Movement-safe 50ms touch prefetch: fires ~70–120ms before onPress
        // while keeping visual dimming at delayPressIn=150 so scrolls never flash.
        touchTimerRef.current = setTimeout(() => {
          touchTimerRef.current = null;
          prefetchedOnTouchRef.current = true;
          runPrefetch();
        }, PREFETCH_TOUCH_DELAY_MS);
      },
      [clearTouchTimer, isOffline, runPrefetch],
    );

    const handleTouchMove = useCallback(
      (event: GestureResponderEvent) => {
        if (touchTimerRef.current === null || !touchOriginRef.current) return;
        const dx = event.nativeEvent.pageX - touchOriginRef.current.x;
        const dy = event.nativeEvent.pageY - touchOriginRef.current.y;
        if (dx * dx + dy * dy > PREFETCH_TOUCH_SLOP_SQ) {
          clearTouchTimer();
        }
      },
      [clearTouchTimer],
    );

    const handleTouchEnd = useCallback(() => {
      clearTouchTimer();
    }, [clearTouchTimer]);

    const handleTouchCancel = useCallback(() => {
      clearTouchTimer();
    }, [clearTouchTimer]);

    const handlePress = useCallback(() => {
      clearTouchTimer();
      const didTouchPrefetch = prefetchedOnTouchRef.current;
      prefetchedOnTouchRef.current = false;

      const navigation = getItemNavigation(item, from);
      markNavTap(navigation);
      // Phones, online: the opened page may draw from this card until its own
      // details arrive, and tap-time query prefetch overlaps the HTTP RTT with
      // the native transition (before router.push mounts the screen).
      const canOptimize = !isOffline && !Platform.isTV;
      const card = canOptimize ? holdTappedCard(item) : undefined;
      const api = canOptimize ? store.get(apiAtom) : null;
      const user = canOptimize ? store.get(userAtom) : null;

      const primaryCached =
        canOptimize && api && user?.Id
          ? isPrimaryQueryCached(queryClient, api, user, item)
          : false;

      // Instant fallback when the tap lasted <50ms or came via accessibility.
      if (canOptimize && !didTouchPrefetch) {
        runPrefetch();
      }

      router.push(
        (card && "params" in navigation
          ? { ...navigation, params: { ...navigation.params, card } }
          : navigation) as any,
      );

      // Start the opened page's top artwork now instead of when the page has
      // mounted and fetched its details. On cold uncached taps, defer by 60ms
      // so the ~100KB backdrop JPEG doesn't compete with critical JSON on HTTP/2.
      if (!canOptimize || !api) return;
      const uris = titlePageArtworkUris(api, item);
      if (uris.length === 0) return;
      const warmArtwork = () => {
        for (const uri of uris) {
          void prefetchServerImage(uri, api.basePath).catch(() => undefined);
        }
      };
      if (primaryCached) {
        warmArtwork();
      } else {
        setTimeout(warmArtwork, COLD_ARTWORK_DEFER_MS);
      }
    }, [
      clearTouchTimer,
      from,
      item,
      router,
      isOffline,
      store,
      queryClient,
      runPrefetch,
    ]);

    const showActionSheet = useCallback(() => {
      if (["Movie", "Episode", "Series", "Season"].includes(item.Type ?? "")) {
        requestActions({ item, isOffline });
      }
    }, [item, isOffline, requestActions]);

    const handleLongPress = useCallback(
      (event: GestureResponderEvent) => {
        if (!isPhoneKid(store.get(userAtom))) {
          (onLongPress ?? showActionSheet)(event);
        }
      },
      [onLongPress, showActionSheet, store],
    );

    const pressedOpacityStyle = useMemo(
      () =>
        activeOpacity === undefined || activeOpacity === 0.2
          ? DEFAULT_PRESSED_STYLE
          : { opacity: activeOpacity },
      [activeOpacity],
    );

    const resolvedStyle = useCallback(
      ({ pressed }: { pressed: boolean }) =>
        pressed ? [style, pressedOpacityStyle] : style,
      [style, pressedOpacityStyle],
    );

    if (
      from === "(home)" ||
      from === "(search)" ||
      from === "(libraries)" ||
      from === "(favorites)" ||
      from === "(watchlists)" ||
      from === "(requests)"
    )
      return (
        <Pressable
          // A card dims only once a finger has rested on it for 150 ms, the
          // wait iOS itself uses inside scrolling lists. A swipe that starts on
          // a card moves sooner than that, so scrolling no longer flashes the
          // card under the finger. A tap still dims it and opens at once, and
          // the long-press menu still appears after the usual half second.
          unstable_pressDelay={delayPressIn}
          android_disableSound={touchSoundDisabled}
          {...(props as PressableProps)}
          style={resolvedStyle}
          onPress={handlePress}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchCancel}
          onLongPress={handleLongPress}
        >
          {children}
        </Pressable>
      );

    return null;
  },
);
