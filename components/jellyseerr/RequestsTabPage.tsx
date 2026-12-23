import { useActionSheet } from "@expo/react-native-action-sheet";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Keyboard,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  RefreshControl,
  ScrollView,
  type StyleProp,
  type TextInput,
  type TextStyle,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PageHead } from "@/components/common/PageHead";
import { Image } from "@/components/common/ServerImage";
import {
  ActivityQueue,
  useActivityRows,
} from "@/components/jellyseerr/activity/ActivityQueue";
import {
  JellyseerrSearchSort,
  JellyserrIndexPage,
} from "@/components/jellyseerr/JellyseerrIndexPage";
import {
  DiscoverFilters,
  type DiscoverMediaFilter,
} from "@/components/search/DiscoverFilters";
import { SearchField } from "@/components/search/SearchField";
import { NeonBoard, sectionAccent } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { hasAnyCustomHeadersAtom } from "@/hooks/useHeadersForUrl";
import {
  jellyseerrApiAtom,
  jellyseerrUserAtom,
  SEERR_IMAGE_SIZES,
} from "@/hooks/useJellyseerr";
import {
  useRequestQueue,
  wakeRequestSync,
  wakeRequestSyncIfStale,
} from "@/hooks/useRequestStatus";
import { useSearchQuery } from "@/hooks/useSearchQuery";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import {
  currentProgressTransport,
  LIVE_REFRESH_EVENT,
} from "@/providers/RequestLiveController";
import { requestScopeBridge } from "@/providers/RequestStatusCoordinator";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import {
  requestLiveGateAtom,
  requestOpenIntentAtom,
  requestProgressAtom,
  requestQueueAtom,
  requestQueueVisibleAtom,
} from "@/utils/atoms/requestStatus";
import { seasonIndexAtom } from "@/utils/atoms/seasonIndex";
import {
  getHeadersForUrl,
  optionsWithOptionalHeaders,
} from "@/utils/customHeaders";
import { eventBus } from "@/utils/eventBus";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import { markNavStart, useFocusNavTimingStage } from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import {
  jellyseerrDetailQueryKey,
  prefetchJellyseerrDetail,
} from "@/utils/query/jellyseerrDetail";
import type { ActivityRowView } from "@/utils/requestStatus/activityRow";
import { canCancel, cancelPath } from "@/utils/requestStatus/cancel";
import {
  READY_PAGE,
  readyRenderCount,
  resolveIntent,
} from "@/utils/requestStatus/intent";
import type { RowMetadata } from "@/utils/requestStatus/metadata";
import { libraryItemIdFor } from "@/utils/requestStatus/stage";
import { lookupLibraryItemId } from "@/utils/requestStatus/sync";
import { store } from "@/utils/store";
import {
  holdTappedSeerrCard,
  type TappedSeerrMediaType,
} from "@/utils/tappedSeerrCard";

const ACCENT = sectionAccent("requests");
const INITIAL_READY_COUNT = Platform.isTV ? READY_PAGE : 12;
const progressProofAtom = selectAtom(requestProgressAtom, (p) => p.proof);

const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage } as const;
const FILTER_WRAP_STYLE = {
  flexDirection: "row",
  flexWrap: "wrap",
  gap: 8,
  paddingHorizontal: Sizes.gutter,
  paddingVertical: 12,
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
} as const;
const HIDDEN_STYLE = { display: "none" } as const;
const REFRESH_COLORS = [ACCENT];

interface RequestsSearchFieldHandle {
  clear: () => void;
}

/**
 * Isolated controlled search strip so per-keystroke state updates never
 * re-render `RequestsTabPage`, `useActivityRows`, or hidden `ActivityQueue`
 * (preventing Android Fabric TextInput keystroke duplication).
 */
const RequestsSearchField = memo(
  forwardRef<
    RequestsSearchFieldHandle,
    {
      placeholder: string;
      accent: string;
      style?: StyleProp<TextStyle>;
      onTypingChange: (typing: boolean) => void;
      onDebouncedSearchChange: (debounced: string) => void;
    }
  >(function RequestsSearchField(
    { placeholder, accent, style, onTypingChange, onDebouncedSearchChange },
    ref,
  ) {
    const [search, setSearch] = useState("");
    const inputRef = useRef<TextInput>(null);
    const typingRef = useRef(false);
    const { query: debouncedSearch, submit: submitSearch } = useSearchQuery(
      search,
      {
        delay: 200,
        minimumLength: 2,
      },
    );

    const handleChangeText = useCallback(
      (text: string) => {
        setSearch(text);
        const nextTyping = text.trim().length > 0;
        if (nextTyping !== typingRef.current) {
          typingRef.current = nextTyping;
          onTypingChange(nextTyping);
        }
      },
      [onTypingChange],
    );

    useImperativeHandle(
      ref,
      () => ({
        clear: () => {
          setSearch((prev) => (prev === "" ? prev : ""));
          if (typingRef.current) {
            typingRef.current = false;
            onTypingChange(false);
          }
        },
      }),
      [onTypingChange],
    );

    useEffect(() => {
      onDebouncedSearchChange(debouncedSearch);
    }, [debouncedSearch, onDebouncedSearchChange]);

    return (
      <SearchField
        ref={inputRef}
        value={search}
        onChangeText={handleChangeText}
        onSubmitEditing={submitSearch}
        placeholder={placeholder}
        accent={accent}
        style={style}
      />
    );
  }),
);

const RequestsTabTimingProbe = memo(function RequestsTabTimingProbe({
  content,
  full,
}: {
  content: boolean;
  full: boolean;
}) {
  useFocusNavTimingStage("requests", "tab", "content", content);
  useFocusNavTimingStage("requests", "tab", "full", full);
  return null;
});

/**
 * The phone's Requests tab (plan 5.6): the request search box on top (sticky), the member's queue
 * below. Typing shows request search results; clearing shows the queue again.
 */
export function RequestsTabPage() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  useSetPageAccent(ACCENT);
  const queue = useRequestQueue();
  const client = useAtomValue(jellyseerrApiAtom);
  const queryClient = useQueryClient();
  const isOffline = useOfflineMode();

  const [typing, setTyping] = useState(false);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [orderBy, setOrderBy] = useState<JellyseerrSearchSort>(
    JellyseerrSearchSort[
      JellyseerrSearchSort.DEFAULT
    ] as unknown as JellyseerrSearchSort,
  );
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [mediaFilter, setMediaFilter] =
    useState<DiscoverMediaFilter>(undefined);

  const scrollRef = useRef<ScrollView>(null);
  const searchControlRef = useRef<RequestsSearchFieldHandle>(null);
  const focusedRef = useRef(false);
  const typingRef = useRef(typing);
  typingRef.current = typing;
  const [intentFocusTick, setIntentFocusTick] = useState(0);
  const [readyCount, setReadyCount] = useState(INITIAL_READY_COUNT);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const queueOffset = useRef(0);
  const rowOffsets = useRef(new Map<number, number>());
  const [layoutTick, setLayoutTick] = useState(0);
  const rows = useActivityRows(queue, client);
  // Read by callbacks without making them change on every live update (rows stay memoized).
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const intent = useAtomValue(requestOpenIntentAtom);
  const seerrUser = useAtomValue(jellyseerrUserAtom);
  const proof = useAtomValue(progressProofAtom);
  const { showActionSheetWithOptions } = useActionSheet();
  const [cancelling, setCancelling] = useState<ReadonlySet<number>>(new Set());

  // Cancel is offered only for a row that may be cancelled and a path that exists (plan 5.7).
  const isCancellable = useCallback(
    (view: ActivityRowView) => {
      const q = store.get(requestQueueAtom);
      if (q.phase !== "ready" || !q.verified) return false;
      if (
        !canCancel(
          view.item,
          view.section,
          q.seerrUserId,
          seerrUser?.permissions,
        )
      )
        return false;
      const progressAvailable =
        q.pinned && proof === "held" && !!currentProgressTransport();
      return cancelPath(view.item, progressAvailable) !== null;
    },
    [seerrUser?.permissions, proof],
  );

  const onCancel = useCallback(
    (view: ActivityRowView, metadata: RowMetadata | undefined) => {
      if (!isCancellable(view)) return;
      const id = view.item.request.id;
      // The sheet pauses live updates while it is open, as on the TV.
      store.set(requestLiveGateAtom, (g) => ({ ...g, sheetOpen: true }));
      showActionSheetWithOptions(
        {
          title:
            metadata?.title ??
            t(
              view.item.request.type === "tv"
                ? "request_status.row.requested_show"
                : "request_status.row.requested_movie",
            ),
          message: t("request_status.cancel.line"),
          options: [
            t("request_status.cancel.confirm"),
            t("request_status.cancel.keep"),
          ],
          destructiveButtonIndex: 0,
          cancelButtonIndex: 1,
        },
        async (index) => {
          store.set(requestLiveGateAtom, (g) => ({ ...g, sheetOpen: false }));
          if (index !== 0) return;
          // Checked again on confirm: the row may have moved on meanwhile.
          const latest = rowsRef.current.find((r) => r.item.request.id === id);
          const current = store
            .get(requestQueueAtom)
            .items.find((i) => i.request.id === id);
          if (
            !latest ||
            !current ||
            !isCancellable({ ...latest, item: current })
          ) {
            setMessage(t("request_status.cancel.failed"));
            return;
          }
          setMessage(null);
          setCancelling((s) => new Set(s).add(id));
          try {
            const line = await requestScopeBridge()?.cancel(id);
            if (line) setMessage(t(line.key, line.params));
          } finally {
            setCancelling((s) => {
              const next = new Set(s);
              next.delete(id);
              return next;
            });
          }
        },
      );
    },
    [isCancellable, showActionSheetWithOptions, t],
  );

  // Sync queue visibility & live gate atoms without re-rendering the entire
  // 650-line RequestsTabPage on every tab focus/blur transition.
  const syncFocusAtoms = useCallback(
    (isFocusedNow: boolean, isTypingNow: boolean) => {
      store.set(requestQueueVisibleAtom, isFocusedNow && !isTypingNow);
      const nextSearchText = isTypingNow ? "1" : "";
      store.set(requestLiveGateAtom, (g) =>
        g.indexFocused === isFocusedNow && g.searchText === nextSearchText
          ? g
          : {
              ...g,
              indexFocused: isFocusedNow,
              searchText: nextSearchText,
            },
      );
    },
    [],
  );

  // Focus is reported from focus callbacks: the tabs freeze on blur.
  // Throttle focus sync wakes to >15s so fast tab switches skip redundant full syncs.
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      syncFocusAtoms(true, typingRef.current);
      wakeRequestSyncIfStale();
      if (store.get(requestOpenIntentAtom) !== null) {
        setIntentFocusTick((n) => n + 1);
      }
      return () => {
        focusedRef.current = false;
        syncFocusAtoms(false, typingRef.current);
      };
    }, [syncFocusAtoms]),
  );

  // The page's part of the live gate (plan 5.5): write boolean `hasSearchText`
  // state ("1" | "") so typing never triggers per-keystroke global re-renders.
  const hasSearchText = typing;
  useEffect(() => {
    syncFocusAtoms(focusedRef.current, hasSearchText);
  }, [hasSearchText, syncFocusAtoms]);
  useEffect(
    () => () => {
      store.set(requestQueueVisibleAtom, false);
      store.set(requestLiveGateAtom, (g) =>
        !g.indexFocused && g.searchText === ""
          ? g
          : {
              ...g,
              indexFocused: false,
              searchText: "",
            },
      );
    },
    [],
  );

  // A different person or server: their search, results and highlights go at once.
  useEffect(() => {
    searchControlRef.current?.clear();
    setReadyCount(INITIAL_READY_COUNT);
    setHighlightedId(null);
    setMessage(null);
    rowOffsets.current.clear();
  }, [queue.accountKey]);

  // Pressing the Requests tab while it is open: clear the box, show the queue, scroll to the top.
  useEffect(
    () =>
      eventBus.on("requestsTabPressed", () => {
        Keyboard.dismiss();
        searchControlRef.current?.clear();
        scrollRef.current?.scrollTo({ y: 0, animated: true });
      }),
    [],
  );

  // Pull to refresh ends when the read settles.
  useEffect(() => {
    if (refreshing && !queue.loading) setRefreshing(false);
  }, [refreshing, queue.loading]);

  // Highlight a row once.
  useEffect(() => {
    if (highlightedId === null) return;
    const timer = setTimeout(() => setHighlightedId(null), 2000);
    return () => clearTimeout(timer);
  }, [highlightedId]);

  // "Open Requests on this row": handled on focus and when a new one arrives while focused.
  useEffect(() => {
    if (!intent || !focusedRef.current) return;
    Keyboard.dismiss();
    if (typing) {
      searchControlRef.current?.clear();
      return;
    }
    searchControlRef.current?.clear();
    const action = resolveIntent(intent, {
      scopeKey: queue.verified ? queue.scopeKey : null,
      rowIds: new Set(rows.map((r) => r.item.request.id)),
      lastSyncSettledAt: queue.lastSyncSettledAt,
    });
    if (action.kind === "wait") return;
    if (action.kind === "scroll") {
      const ready = rows.filter((r) => r.section === "READY");
      const readyIndex = ready.findIndex(
        (r) => r.item.request.id === action.requestId,
      );
      const needed = readyRenderCount(
        readyCount,
        readyIndex >= 0 ? readyIndex : null,
      );
      if (needed !== readyCount) {
        setReadyCount(needed);
        return;
      }
      const y = rowOffsets.current.get(action.requestId);
      if (y === undefined) return;
      scrollRef.current?.scrollTo({
        y: Math.max(0, queueOffset.current + y - 96),
        animated: true,
      });
      setHighlightedId(action.requestId);
    } else if (action.kind === "consume") {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    }
    store.set(requestOpenIntentAtom, null);
  }, [
    intent,
    intentFocusTick,
    typing,
    rows,
    queue.verified,
    queue.scopeKey,
    queue.lastSyncSettledAt,
    readyCount,
    layoutTick,
  ]);

  const onRowLayout = useCallback(
    (requestId: number, event: LayoutChangeEvent) => {
      rowOffsets.current.set(requestId, event.nativeEvent.layout.y);
      if (store.get(requestOpenIntentAtom)?.requestId === requestId)
        setLayoutTick((n) => n + 1);
    },
    [],
  );

  // Ready renders 12 rows initially on phone and extends by 30 as the scroll nears the end.
  const readyTotal = useMemo(
    () => rows.filter((r) => r.section === "READY").length,
    [rows],
  );
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (typing || readyCount >= readyTotal) return;
      const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
      if (
        layoutMeasurement.height + contentOffset.y >=
        contentSize.height - 600
      ) {
        setReadyCount((c) => c + READY_PAGE);
      }
    },
    [typing, readyCount, readyTotal],
  );

  const onOpen = useCallback(
    async (view: ActivityRowView, metadata: RowMetadata | undefined) => {
      const start = store.get(requestQueueAtom);
      if (start.phase !== "ready" || !client) return;
      const request = view.item.request;
      setMessage(null);
      if (!view.watchable) {
        const tmdbId = request.media?.tmdbId;
        const posterSrc = metadata?.posterPath
          ? client.imageProxy(
              metadata.posterPath,
              SEERR_IMAGE_SIZES.poster.filter,
              SEERR_IMAGE_SIZES.poster.width,
            )
          : undefined;
        const detailMediaType =
          request.type === "movie" || request.type === "tv"
            ? request.type
            : undefined;
        const cachedDetails =
          tmdbId != null && detailMediaType
            ? queryClient.getQueryData<MovieDetails | TvDetails>(
                jellyseerrDetailQueryKey(detailMediaType, Number(tmdbId)),
              )
            : undefined;
        const card =
          !Platform.isTV && tmdbId != null && onlineManager.isOnline()
            ? holdTappedSeerrCard({
                id: Number(tmdbId),
                mediaType: request.type as TappedSeerrMediaType,
                title:
                  metadata?.title ??
                  (request.type === "tv"
                    ? (cachedDetails as TvDetails | undefined)?.name
                    : (cachedDetails as MovieDetails | undefined)?.title) ??
                  undefined,
                releaseYear: metadata?.year ?? undefined,
                posterPath:
                  metadata?.posterPath ??
                  cachedDetails?.posterPath ??
                  undefined,
                backdropPath: cachedDetails?.backdropPath ?? undefined,
                overview: cachedDetails?.overview ?? undefined,
                voteAverage: cachedDetails?.voteAverage,
                voteCount: cachedDetails?.voteCount,
                mediaInfo:
                  cachedDetails?.mediaInfo ?? request.media ?? undefined,
                posterSrc,
              })
            : undefined;
        if (tmdbId != null) {
          markNavStart("jellyseerr", `${request.type}:${tmdbId}`);
        }
        if (tmdbId != null && detailMediaType) {
          void prefetchJellyseerrDetail(
            queryClient,
            client,
            detailMediaType,
            Number(tmdbId),
            { includeRatings: true, isTV: Platform.isTV },
          );
        }
        router.push({
          pathname: "/(auth)/(tabs)/(requests)/jellyseerr/page",
          params: {
            id: String(tmdbId ?? ""),
            mediaType: request.type,
            // Omit posterSrc (%3A%2F%2F) & mediaTitle when tappedCard carries
            // them so resolveLocalStackPush pushes synchronously.
            ...(card
              ? { card }
              : {
                  mediaTitle: metadata?.title ?? "",
                  posterSrc: posterSrc ?? "",
                }),
            ...(metadata?.year ? { releaseYear: String(metadata.year) } : {}),
            canRequest: "false",
          },
        });
        if (
          cachedDetails?.backdropPath &&
          !Platform.isTV &&
          onlineManager.isOnline()
        ) {
          const backdropUri = client.imageProxy(
            cachedDetails.backdropPath,
            SEERR_IMAGE_SIZES.backdrop.filter,
            SEERR_IMAGE_SIZES.backdrop.width,
          );
          const headers = store.get(hasAnyCustomHeadersAtom)
            ? getHeadersForUrl(backdropUri, {
                jellyseerrBaseUrl: client.axios.defaults.baseURL,
              })
            : undefined;
          void Image.prefetch(
            backdropUri,
            optionsWithOptionalHeaders(
              { cachePolicy: "memory-disk" as const },
              headers,
            ),
          ).catch(() => undefined);
        }
        return;
      }
      try {
        const id = await lookupLibraryItemId(
          {
            movie: async (tmdb) => {
              const cached = queryClient.getQueryData<MovieDetails>([
                "jellyseerr",
                "detail",
                "movie",
                Number(tmdb),
              ]);
              if (libraryItemIdFor(cached?.mediaInfo, request.is4k === true))
                return cached as never;
              const fetched = await client.movieDetails(tmdb);
              if (fetched) {
                queryClient.setQueryData(
                  ["jellyseerr", "detail", "movie", Number(tmdb)],
                  fetched,
                );
              }
              return fetched as never;
            },
            tv: async (tmdb) => {
              const cached = queryClient.getQueryData<TvDetails>([
                "jellyseerr",
                "detail",
                "tv",
                Number(tmdb),
              ]);
              if (libraryItemIdFor(cached?.mediaInfo, request.is4k === true))
                return cached as never;
              const fetched = await client.tvDetails(tmdb);
              if (fetched) {
                queryClient.setQueryData(
                  ["jellyseerr", "detail", "tv", Number(tmdb)],
                  fetched,
                );
              }
              return fetched as never;
            },
          },
          request,
        );
        // The scope and the row must be the same after the read.
        const now = store.get(requestQueueAtom);
        const row = now.items.find((i) => i.request.id === request.id)?.request;
        if (
          !id ||
          !now.verified ||
          now.scopeKey !== start.scopeKey ||
          !row ||
          row.requestedBy?.id !== request.requestedBy?.id ||
          row.media?.tmdbId !== request.media?.tmdbId ||
          row.type !== request.type ||
          (row.is4k === true) !== (request.is4k === true)
        ) {
          throw new Error("changed");
        }
        markNavStart(request.type === "tv" ? "series" : "item", id);
        if (!Platform.isTV && !isOffline && onlineManager.isOnline()) {
          const api = store.get(apiAtom);
          const user = store.get(userAtom);
          if (api && user?.Id) {
            let rememberedSeasonIndex: number | undefined;
            if (request.type === "tv") {
              const raw = store.get(seasonIndexAtom)?.[id];
              if (raw !== null && raw !== undefined && raw !== "") {
                const parsed = Number(raw);
                if (!Number.isNaN(parsed)) rememberedSeasonIndex = parsed;
              }
            }
            void prefetchItemRoute(
              queryClient,
              api,
              user,
              {
                Id: id,
                Type: request.type === "tv" ? "Series" : "Movie",
                Name: metadata?.title ?? undefined,
              },
              {
                isOffline: false,
                isTV: false,
                rememberedSeasonIndex,
              },
            );
          }
        }
        router.push(
          request.type === "tv"
            ? {
                pathname: "/(auth)/(tabs)/(requests)/series/[id]",
                params: { id },
              }
            : {
                pathname: "/(auth)/(tabs)/(requests)/items/page",
                params: { id },
              },
        );
      } catch {
        setMessage(t("request_status.row.couldnt_open"));
      }
    },
    [client, isOffline, queryClient, router, t],
  );

  const onRefresh = useCallback(() => {
    if (typingRef.current || !queue.verified) return;
    setRefreshing(true);
    eventBus.emit(LIVE_REFRESH_EVENT);
    wakeRequestSync();
  }, [queue.verified]);

  const onQueueLayout = useCallback((e: LayoutChangeEvent) => {
    queueOffset.current = e.nativeEvent.layout.y;
  }, []);

  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left,
      paddingRight: insets.right,
      paddingBottom: 60,
    }),
    [insets.left, insets.right],
  );

  const searchAllowed = queue.phase === "ready" && queue.verified;
  const requestsContent =
    (queue.phase === "ready" &&
      queue.verified &&
      (rows.length > 0 ||
        (queue.lastUpdated !== null && queue.syncComplete))) ||
    queue.phase === "unavailable" ||
    queue.phase === "connect" ||
    queue.phase === "sign_in_again" ||
    (queue.phase === "reconnecting" && rows.length > 0);
  const requestsFull =
    (queue.phase === "ready" &&
      queue.verified &&
      queue.lastSyncSettledAt !== null) ||
    queue.phase === "unavailable" ||
    queue.phase === "connect" ||
    queue.phase === "sign_in_again";
  return (
    <View style={STAGE_STYLE}>
      <RequestsTabTimingProbe content={requestsContent} full={requestsFull} />
      <ScrollView
        ref={scrollRef}
        keyboardDismissMode='on-drag'
        keyboardShouldPersistTaps='handled'
        contentInsetAdjustmentBehavior='automatic'
        stickyHeaderIndices={[1]}
        onScroll={onScroll}
        scrollEventThrottle={200}
        refreshControl={
          // Always mounted: adding or removing it rebuilds the page around the
          // search field, which then drops the keyboard. Off while typing.
          <RefreshControl
            refreshing={refreshing}
            enabled={!typing && queue.verified}
            tintColor={ACCENT}
            colors={REFRESH_COLORS}
            onRefresh={onRefresh}
          />
        }
        contentContainerStyle={contentContainerStyle}
      >
        <PageHead title={t("tabs.requests")} accent={ACCENT} />
        <RequestsSearchField
          ref={searchControlRef}
          placeholder={t("search.search")}
          accent={ACCENT}
          onTypingChange={setTyping}
          onDebouncedSearchChange={setDebouncedSearch}
        />
        {typing && searchAllowed ? (
          <View>
            <View style={FILTER_WRAP_STYLE}>
              <DiscoverFilters
                mediaFilter={mediaFilter}
                setMediaFilter={setMediaFilter}
                showSort={debouncedSearch.length > 0}
                jellyseerrOrderBy={orderBy}
                setJellyseerrOrderBy={setOrderBy}
                jellyseerrSortOrder={sortOrder}
                setJellyseerrSortOrder={setSortOrder}
                t={t}
              />
            </View>
            <JellyserrIndexPage
              searchQuery={debouncedSearch}
              sortType={orderBy}
              order={sortOrder}
              mediaTypeFilter={mediaFilter}
              showDiscover={false}
            />
          </View>
        ) : null}
        <View
          style={typing && searchAllowed ? HIDDEN_STYLE : undefined}
          onLayout={onQueueLayout}
        >
          <ActivityQueue
            queue={queue}
            rows={rows}
            client={client}
            readyCount={readyCount}
            highlightedId={highlightedId}
            message={message}
            onOpen={onOpen}
            onRowLayout={onRowLayout}
            isCancellable={isCancellable}
            onCancel={onCancel}
            cancelling={cancelling}
          />
        </View>
      </ScrollView>
    </View>
  );
}
