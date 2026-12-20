import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { getLocales } from "expo-localization";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import {
  type LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { type JellyseerrApi, SEERR_IMAGE_SIZES } from "@/hooks/useJellyseerr";
import { storage } from "@/utils/mmkv";
import { phoneSignal } from "@/utils/query/phoneSignal";
import {
  type ActivityProgress,
  type ActivityRowView,
  detailLine,
} from "@/utils/requestStatus/activityRow";
import {
  type RowMetadata,
  type TitleDetailsLike,
  titleMetadata,
} from "@/utils/requestStatus/metadata";
import {
  getCachedRowMetadataEntry,
  setCachedRowMetadata,
} from "@/utils/requestStatus/rowMetadataCache";
import type {
  OwnRequest,
  Text as RequestText,
} from "@/utils/requestStatus/types";
import {
  ActivityPalette,
  ActivityProgress as ActivityProgressView,
  sectionColor,
  WatchNowPill,
} from "./ActivityParts";

export const deviceCountry = () => getLocales()[0]?.regionCode ?? null;

const WAITING_MOVIE_META_STALE_MS = 60 * 60 * 1000;
const STABLE_META_STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Per-title metadata, keyed by scope under its own key root (never in the React Query offline
 * cache). Hydrated synchronously from the public TMDB `rowMetadataCache` (Rule 3: public TMDB
 * fields only) and seeds `["jellyseerr", "detail", type, numericId]` when details are fetched.
 */
export function requestTitleQuery(
  client: JellyseerrApi | undefined,
  scopeKey: string | null,
  request: OwnRequest,
  queryClient?: QueryClient,
) {
  const tmdbId = request.media?.tmdbId ?? null;
  const type = request.type;
  const cached =
    !Platform.isTV && tmdbId != null
      ? getCachedRowMetadataEntry(storage, type, tmdbId)
      : undefined;
  const staleTime =
    type === "tv" || request.media?.status === 5
      ? STABLE_META_STALE_MS
      : WAITING_MOVIE_META_STALE_MS;
  return {
    queryKey: ["requestStatus", "title", scopeKey, type, tmdbId],
    queryFn: async (ctx: { signal: AbortSignal }): Promise<RowMetadata> => {
      const signal = phoneSignal(ctx, Platform.isTV);
      const details =
        type === "tv"
          ? await client!.tvDetails(tmdbId!, signal)
          : await client!.movieDetails(tmdbId!, signal);
      const meta = titleMetadata(
        details as unknown as TitleDetailsLike,
        type,
        deviceCountry(),
      );
      if (!Platform.isTV && tmdbId != null) {
        setCachedRowMetadata(storage, type, tmdbId, meta);
      }
      if (queryClient && details && tmdbId != null) {
        queryClient.setQueryData(
          ["jellyseerr", "detail", type, Number(tmdbId)],
          details,
        );
      }
      return meta;
    },
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.updatedAt,
    enabled: !!client && !!scopeKey && tmdbId != null,
    staleTime,
    gcTime: 60 * 60 * 1000,
  };
}

interface Props {
  view: ActivityRowView;
  client: JellyseerrApi | undefined;
  scopeKey: string | null;
  /** Reconnecting: actions are off. */
  disabled: boolean;
  /** Arriving from a submit or a pop-up: highlighted once. */
  highlighted: boolean;
  onOpen: (view: ActivityRowView, metadata: RowMetadata | undefined) => void;
  onLayout?: (requestId: number, event: LayoutChangeEvent) => void;
  /** Long-press (or the screen-reader action) offers to cancel (plan 5.7). */
  cancellable?: boolean;
  onCancel?: (view: ActivityRowView, metadata: RowMetadata | undefined) => void;
  /** A cancel is in flight for this row. */
  inert?: boolean;
}

function sameParams(
  a: RequestText["params"],
  b: RequestText["params"],
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function sameText(
  a: RequestText | null | undefined,
  b: RequestText | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.key === b.key && sameParams(a.params, b.params);
}

function sameProgress(a: ActivityProgress, b: ActivityProgress): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  if (a.kind === "bar" && b.kind === "bar") return a.fraction === b.fraction;
  if (a.kind === "note" && b.kind === "note") {
    return a.emphasized === b.emphasized && sameText(a.text, b.text);
  }
  return true;
}

const sameView = (a: ActivityRowView, b: ActivityRowView) =>
  a.item.request === b.item.request &&
  a.section === b.section &&
  a.stale === b.stale &&
  a.watchable === b.watchable &&
  sameText(a.status, b.status) &&
  sameText(a.detail, b.detail) &&
  sameProgress(a.progress, b.progress);

/** Each row re-renders only when what it shows changed, so a percentage moves one row. */
const sameProps = (a: Props, b: Props) =>
  sameView(a.view, b.view) &&
  a.client === b.client &&
  a.scopeKey === b.scopeKey &&
  a.disabled === b.disabled &&
  a.highlighted === b.highlighted &&
  a.onOpen === b.onOpen &&
  a.onLayout === b.onLayout &&
  a.cancellable === b.cancellable &&
  a.onCancel === b.onCancel &&
  a.inert === b.inert;

/** One queue row: poster, title, "2019 · Movie · 4K", status, detail, progress or Watch now. */
export const ActivityRow = memo(function ActivityRow({
  view,
  client,
  scopeKey,
  disabled,
  highlighted,
  onOpen,
  onLayout,
  cancellable,
  onCancel,
  inert,
}: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const request = view.item.request;
  const { data: metadata } = useQuery(
    requestTitleQuery(client, scopeKey, request, queryClient),
  );
  const isTv = request.type === "tv";
  const typeColor = isTv ? ActivityPalette.series : ActivityPalette.movie;
  const title =
    metadata?.title ??
    t(
      isTv
        ? "request_status.row.requested_show"
        : "request_status.row.requested_movie",
    );
  const typeWord = t(
    isTv ? "request_status.row.series" : "request_status.row.movie",
  );
  const meta = [
    metadata?.year ?? null,
    typeWord,
    request.is4k ? t("request_status.row.four_k") : null,
  ]
    .filter((p) => p !== null)
    .join(" · ");
  const status = t(view.status.key, view.status.params);
  const detail = detailLine(view, (k, p) => t(k, p));
  const statusColor =
    view.section === "ACTIVE" ? NeonBoard.text : sectionColor(view.section);
  const progressNote =
    !view.watchable && view.progress.kind === "note"
      ? t(view.progress.text.key, view.progress.text.params)
      : null;
  const label = [
    title,
    meta,
    status,
    detail,
    progressNote,
    view.watchable ? t("request_status.row.watch_now") : null,
  ]
    .filter(Boolean)
    .join(", ");
  // Canonical poster width (384) shares expo-image RAM/disk cache with JellyseerrPoster & detail page.
  const poster = metadata?.posterPath
    ? client?.imageProxy(
        metadata.posterPath,
        SEERR_IMAGE_SIZES.poster.filter,
        SEERR_IMAGE_SIZES.poster.width,
      )
    : null;

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || inert }}
      accessibilityActions={
        cancellable
          ? [{ name: "cancel", label: t("request_status.cancel.confirm") }]
          : undefined
      }
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === "cancel") onCancel?.(view, metadata);
      }}
      disabled={disabled || inert}
      onPress={() => onOpen(view, metadata)}
      onLongPress={cancellable ? () => onCancel?.(view, metadata) : undefined}
      onLayout={onLayout ? (e) => onLayout(request.id, e) : undefined}
      style={({ pressed }) => [
        styles.row,
        highlighted && { borderColor: sectionColor(view.section) },
        (pressed || disabled || inert) && {
          opacity: disabled || inert ? 0.55 : 0.8,
        },
      ]}
    >
      <View style={styles.poster}>
        {poster ? (
          <Image
            source={{ uri: poster }}
            recyclingKey={poster}
            transition={0}
            style={styles.posterImage}
            contentFit='cover'
          />
        ) : null}
      </View>
      <View style={styles.middle}>
        <Text variant='body' numberOfLines={1} style={{ fontWeight: "700" }}>
          {title}
        </Text>
        <Text
          variant='caption'
          numberOfLines={1}
          style={{ color: typeColor, fontWeight: "700" }}
        >
          {meta}
        </Text>
        <Text
          variant='caption'
          numberOfLines={1}
          style={{ color: statusColor, fontWeight: "700", marginTop: 2 }}
        >
          {status}
        </Text>
        {detail ? (
          <Text variant='caption' muted numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
      <View style={styles.right}>
        {view.watchable ? (
          <WatchNowPill solid={view.section === "READY"} />
        ) : (
          <ActivityProgressView progress={view.progress} color={typeColor} />
        )}
      </View>
    </Pressable>
  );
}, sameProps);

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: NeonBoard.line,
    backgroundColor: NeonBoard.card,
  },
  poster: {
    width: 40,
    height: 60,
    borderRadius: 3,
    overflow: "hidden",
    backgroundColor: NeonBoard.card2,
  },
  posterImage: { width: 40, height: 60 },
  middle: { flex: 1, minWidth: 0 },
  right: { maxWidth: 120, alignItems: "flex-end" },
});
