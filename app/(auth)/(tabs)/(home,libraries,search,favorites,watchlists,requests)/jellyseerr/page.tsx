import { Feather } from "@expo/vector-icons";
import { BottomSheetModal, BottomSheetTextInput } from "@gorhom/bottom-sheet";
import type { BottomSheetModalMethods } from "@gorhom/bottom-sheet/lib/typescript/types";
import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useAtomValue, useStore } from "jotai";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { toast } from "sonner-native";
import { Button } from "@/components/Button";
import { NeonSheet, neonSheetModalProps } from "@/components/common/NeonSheet";
import { Image } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import { GenreTags } from "@/components/GenreTags";
import Cast from "@/components/jellyseerr/Cast";
import DetailFacts from "@/components/jellyseerr/DetailFacts";
import { jellyseerrTypeAccent } from "@/components/jellyseerr/JellyseerrMediaIcon";
import type { RequestSeasonsSheetHandle } from "@/components/jellyseerr/RequestSeasonsSheet";
import { TitleNotice } from "@/components/jellyseerr/TitleProgress";
import { OverviewText } from "@/components/OverviewText";
import { ParallaxScrollView } from "@/components/ParallaxPage";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import { JellyserrRatings } from "@/components/Ratings";
import JellyseerrSeasons from "@/components/series/JellyseerrSeasons";
import { ItemActions } from "@/components/series/SeriesActions";
import { NeonBoard, sectionAccent } from "@/constants/Colors";
import { FontFace, Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import { useDismissKeyboardOnLeave } from "@/hooks/useDismissKeyboardOnLeave";
import {
  type JellyseerrApi,
  jellyseerrApiAtom,
  jellyseerrUserAtom,
  SEERR_IMAGE_SIZES,
} from "@/hooks/useJellyseerr";
import { useOpenRequestRow, useRequestQueue } from "@/hooks/useRequestStatus";
import {
  toastSubmitError,
  useSubmitOwnRequest,
} from "@/hooks/useSubmitOwnRequest";
import { useTitleProgress, useTitleStatus } from "@/hooks/useTitleProgress";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { useJellyseerrCanRequest } from "@/utils/_jellyseerr/useJellyseerrCanRequest";
import { seasonIndexAtom } from "@/utils/atoms/seasonIndex";
import { useStackHeaderRight } from "@/utils/customHeaderSlot";
import { ANIME_KEYWORD_ID } from "@/utils/jellyseerr/server/api/themoviedb/constants";
import {
  type IssueType,
  IssueTypeName,
} from "@/utils/jellyseerr/server/constants/issue";
import {
  MediaRequestStatus,
  MediaType,
} from "@/utils/jellyseerr/server/constants/media";
import type MediaRequest from "@/utils/jellyseerr/server/entity/MediaRequest";
import type { MediaRequestBody } from "@/utils/jellyseerr/server/interfaces/api/requestInterfaces";
import {
  hasPermission,
  Permission,
} from "@/utils/jellyseerr/server/lib/permissions";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type {
  MovieResult,
  TvResult,
} from "@/utils/jellyseerr/server/models/Search";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import { markNavStart, useNavTimingStage } from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import { phoneSignal } from "@/utils/query/phoneSignal";
import {
  initialSeasonSelection,
  type RequestSeason,
  requestSeasonsFor,
  type SeasonPickerStart,
} from "@/utils/requestSeasons";
import {
  ownRequestForTitle,
  titleStageAction,
} from "@/utils/requestStatus/titlePage";
import { useTappedSeerrCard } from "@/utils/tappedSeerrCard";

const TVJellyseerrPage = Platform.isTV
  ? (require("@/components/jellyseerr/tv")
      .TVJellyseerrPage as typeof import("@/components/jellyseerr/tv").TVJellyseerrPage)
  : null;

type RequestModalComponent =
  typeof import("@/components/jellyseerr/RequestModal").default;
let cachedRequestModal: RequestModalComponent | null = null;
function getRequestModal(): RequestModalComponent {
  if (!cachedRequestModal) {
    cachedRequestModal =
      require("@/components/jellyseerr/RequestModal").default;
  }
  return cachedRequestModal!;
}

type RequestSeasonsSheetComponent =
  typeof import("@/components/jellyseerr/RequestSeasonsSheet").default;
let cachedRequestSeasonsSheet: RequestSeasonsSheetComponent | null = null;
function getRequestSeasonsSheet(): RequestSeasonsSheetComponent {
  if (!cachedRequestSeasonsSheet) {
    cachedRequestSeasonsSheet =
      require("@/components/jellyseerr/RequestSeasonsSheet").default;
  }
  return cachedRequestSeasonsSheet!;
}

const EMPTY_SEASONS: RequestSeason[] = [];
const EMPTY_GENRES: string[] = [];
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;
const ROOT_STAGE_STYLE = {
  flex: 1,
  backgroundColor: NeonBoard.stage,
} as const;
const FULL_IMAGE_STYLE = { width: "100%", height: "100%" } as const;
const BACKDROP_FALLBACK_STYLE = {
  width: "100%",
  height: "100%",
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: NeonBoard.card2,
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
} as const;
const STAGE_BG_STYLE = { backgroundColor: NeonBoard.stage } as const;
const SECTIONS_STACK_STYLE = { gap: 16 } as const;
const CONTENT_GUTTER_STYLE = { paddingHorizontal: Sizes.gutter } as const;
const HEADER_ROW_STYLE = {
  flexDirection: "row",
  justifyContent: "space-between",
  alignItems: "flex-end",
  gap: 12,
} as const;
const FLEX_ONE_STYLE = { flex: 1 } as const;
const TITLE_STYLE = { marginTop: 2 } as const;
const YEAR_STYLE = { marginTop: 4 } as const;
const POSTER_FRAME_STYLE = {
  width: Sizes.posterSmall.w,
  height: Sizes.posterSmall.h,
  borderWidth: 1,
  borderColor: NeonBoard.line,
  backgroundColor: NeonBoard.card2,
  overflow: "hidden",
} as const;
const ACTION_BUTTON_STYLE = { marginTop: 16 } as const;
const ACTION_ROW_STYLE = {
  flexDirection: "row",
  gap: 8,
  marginTop: 16,
} as const;
const MANAGE_STACK_STYLE = { gap: 8, marginTop: 16 } as const;
const MANAGE_ROW_STYLE = { flexDirection: "row", gap: 8 } as const;
const DETAIL_FACTS_STYLE = {
  paddingHorizontal: Sizes.gutter,
  borderTopWidth: 1,
  borderBottomWidth: 1,
  borderColor: NeonBoard.line,
} as const;

const ReportIssueSheet: React.FC<{
  sheetRef: React.RefObject<BottomSheetModal | null>;
  jellyseerrApi: JellyseerrApi | undefined;
  mediaInfoId: number | undefined;
  openNonce: number;
}> = ({ sheetRef, jellyseerrApi, mediaInfoId, openNonce }) => {
  const { t } = useTranslation();
  const [issueType, setIssueType] = useState<IssueType>();
  const [issueMessage, setIssueMessage] = useState<string>();
  const [issueTypeDropdownOpen, setIssueTypeDropdownOpen] = useState(false);

  useEffect(() => {
    if (openNonce > 0) {
      sheetRef.current?.present();
    }
  }, [openNonce, sheetRef]);

  const submitIssue = useCallback(() => {
    if (issueType && issueMessage && mediaInfoId != null) {
      jellyseerrApi
        ?.submitIssue(mediaInfoId, Number(issueType), issueMessage)
        .then(() => {
          setIssueType(undefined);
          setIssueMessage(undefined);
          sheetRef.current?.close();
        });
    }
  }, [jellyseerrApi, mediaInfoId, issueType, issueMessage, sheetRef]);

  const handleIssueModalDismiss = useCallback(() => {
    setIssueTypeDropdownOpen(false);
  }, []);

  const issueTypeOptionGroups = useMemo(
    () => [
      {
        title: t("jellyseerr.types"),
        options: Object.entries(IssueTypeName)
          .reverse()
          .map(([key, value]) => ({
            type: "radio" as const,
            label: value,
            value: key,
            selected: key === String(issueType),
            onPress: () => setIssueType(key as unknown as IssueType),
          })),
      },
    ],
    [issueType, t],
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      {...neonSheetModalProps}
      stackBehavior='push'
      onDismiss={handleIssueModalDismiss}
    >
      <NeonSheet
        eyebrow={t("jellyseerr.report_issue_button")}
        title={t("jellyseerr.whats_wrong")}
        accent={NeonBoard.warn}
        onClose={() => sheetRef.current?.close()}
        primary={
          <Button accent={NeonBoard.warn} onPress={submitIssue}>
            {t("jellyseerr.submit_button")}
          </Button>
        }
      >
        <PlatformDropdown
          groups={issueTypeOptionGroups}
          trigger={
            <View
              style={{
                minHeight: 52,
                paddingLeft: Sizes.rowLead,
                paddingRight: Sizes.gutter,
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: NeonBoard.card2,
                borderBottomWidth: 1,
                borderBottomColor: NeonBoard.line,
              }}
            >
              <Text variant='rowTitle' style={{ flex: 1 }}>
                {t("jellyseerr.issue_type")}
              </Text>
              <Text
                variant='rowTitle'
                accent={NeonBoard.warn}
                numberOfLines={1}
                style={{ maxWidth: "55%", fontSize: 14 }}
              >
                {issueType
                  ? IssueTypeName[issueType]
                  : t("jellyseerr.select_an_issue")}
              </Text>
              <Feather
                name='chevron-down'
                size={16}
                color={NeonBoard.warn}
                style={{ marginLeft: 6 }}
              />
            </View>
          }
          title={t("jellyseerr.types")}
          open={issueTypeDropdownOpen}
          onOpenChange={setIssueTypeDropdownOpen}
        />
        <View
          style={{
            marginHorizontal: Sizes.gutter,
            marginTop: 12,
            minHeight: 96,
            padding: 12,
            backgroundColor: NeonBoard.card2,
            borderWidth: 1,
            borderColor: NeonBoard.line2,
          }}
        >
          <BottomSheetTextInput
            multiline
            maxLength={254}
            style={{
              color: NeonBoard.text,
              ...FontFace.body,
              fontSize: 18,
              minHeight: 72,
              textAlignVertical: "top",
            }}
            selectionColor={NeonBoard.warn}
            cursorColor={NeonBoard.warn}
            clearButtonMode='always'
            placeholder={t("jellyseerr.describe_the_issue")}
            placeholderTextColor={NeonBoard.low}
            // Issue with multiline + Textinput inside a portal
            // https://github.com/callstack/react-native-paper/issues/1668
            defaultValue={issueMessage}
            onChangeText={setIssueMessage}
          />
        </View>
      </NeonSheet>
    </BottomSheetModal>
  );
};

// Mobile page component
const MobilePage: React.FC = () => {
  useDismissKeyboardOnLeave();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams();
  const { t } = useTranslation();
  const router = useRouter();
  const itemOrigin = useItemNavigationOrigin();
  const { submit, submitting } = useSubmitOwnRequest();
  const queue = useRequestQueue();
  const openRequestRow = useOpenRequestRow();

  const {
    mediaTitle,
    releaseYear,
    posterSrc,
    mediaType,
    card: cardParam,
    ...result
  } = params as unknown as {
    mediaTitle?: string;
    releaseYear?: string | number;
    canRequest?: string;
    posterSrc?: string;
    mediaType: MediaType;
    card?: string | string[];
  } & Partial<MovieResult | TvResult | MovieDetails | TvDetails>;

  const queryClient = useQueryClient();
  const store = useStore();
  const isOffline = useOfflineMode();
  const jellyseerrApi = useAtomValue(jellyseerrApiAtom);
  const jellyseerrUser = useAtomValue(jellyseerrUserAtom);

  const numericId = useMemo(() => {
    const n = Number(result.id);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }, [result.id]);

  const tappedCard = useTappedSeerrCard(
    mediaType,
    numericId,
    cardParam,
    !Platform.isTV && onlineManager.isOnline(),
  );

  // Defer below-the-fold sections (JellyseerrSeasons, DetailFacts, Cast) by
  // 1 rAF on phones so initial above-the-fold mount commits faster with zero
  // visible pop-in.
  const [showBelowFold, setShowBelowFold] = useState(() => Platform.isTV);
  useEffect(() => {
    if (Platform.isTV) return;
    const raf = requestAnimationFrame(() => setShowBelowFold(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const [requestBody, _setRequestBody] = useState<MediaRequestBody>();
  const [advancedModalMounted, setAdvancedModalMounted] = useState(false);
  const [advancedModalOpen, setAdvancedModalOpen] = useState(false);
  const [seasonSheetMounted, setSeasonSheetMounted] = useState(false);
  const [issueModalOpenNonce, setIssueModalOpenNonce] = useState(0);
  const pendingSeasonsRef = useRef<number[] | null>(null);
  const advancedReqModalRef = useRef<BottomSheetModalMethods>(null);
  const bottomSheetModalRef = useRef<BottomSheetModal>(null);
  const seasonSheetRef = useRef<RequestSeasonsSheetHandle>(null);

  const {
    data: details,
    isLoading,
    refetch,
  } = useQuery({
    enabled: !!jellyseerrApi && numericId !== undefined,
    queryKey: ["jellyseerr", "detail", mediaType, numericId],
    staleTime: Freshness.default,
    refetchOnReconnect: true,
    refetchOnWindowFocus: false,
    retryOnMount: true,
    queryFn: async (ctx) => {
      const signal = phoneSignal(ctx, Platform.isTV);
      return mediaType === MediaType.MOVIE
        ? jellyseerrApi?.movieDetails(numericId!, signal)
        : jellyseerrApi?.tvDetails(numericId!, signal);
    },
  });

  const displayTitle = useMemo(() => {
    const fromDetails =
      mediaType === MediaType.MOVIE
        ? (details as MovieDetails | undefined)?.title
        : (details as TvDetails | undefined)?.name;
    return fromDetails || tappedCard?.title || mediaTitle || "";
  }, [details, mediaType, tappedCard?.title, mediaTitle]);

  const displayYear = useMemo(() => {
    const date =
      mediaType === MediaType.MOVIE
        ? (details as MovieDetails | undefined)?.releaseDate
        : (details as TvDetails | undefined)?.firstAirDate;
    const fromDetails = date ? new Date(date).getFullYear() : Number.NaN;
    if (!Number.isNaN(fromDetails)) return fromDetails;
    if (tappedCard?.releaseYear !== undefined) return tappedCard.releaseYear;
    const fromParam = releaseYear ? Number(releaseYear) : Number.NaN;
    return !Number.isNaN(fromParam) ? fromParam : undefined;
  }, [details, mediaType, tappedCard?.releaseYear, releaseYear]);

  const backdropPath =
    details?.backdropPath || tappedCard?.backdropPath || result.backdropPath;
  const backdropUri = useMemo(
    () =>
      backdropPath
        ? jellyseerrApi?.imageProxy(
            backdropPath,
            SEERR_IMAGE_SIZES.backdrop.filter,
            SEERR_IMAGE_SIZES.backdrop.width,
          )
        : undefined,
    [backdropPath, jellyseerrApi],
  );

  const resolvedPosterPath =
    details?.posterPath || tappedCard?.posterPath || result.posterPath;
  const posterUri = useMemo(
    () =>
      tappedCard?.posterSrc ||
      posterSrc ||
      (resolvedPosterPath
        ? jellyseerrApi?.imageProxy(
            resolvedPosterPath,
            SEERR_IMAGE_SIZES.poster.filter,
            SEERR_IMAGE_SIZES.poster.width,
          )
        : undefined),
    [tappedCard?.posterSrc, posterSrc, resolvedPosterPath, jellyseerrApi],
  );

  const backdropSource = useMemo(
    () => (backdropUri ? { uri: backdropUri } : undefined),
    [backdropUri],
  );
  const posterSource = useMemo(
    () => (posterUri ? { uri: posterUri } : undefined),
    [posterUri],
  );

  const displayOverview =
    details?.overview || tappedCard?.overview || result.overview;

  const ratingsResult = useMemo(
    () => ({
      id: numericId,
      mediaType,
      voteAverage:
        details?.voteAverage ?? tappedCard?.voteAverage ?? result.voteAverage,
      voteCount:
        details?.voteCount ?? tappedCard?.voteCount ?? result.voteCount,
    }),
    [
      numericId,
      mediaType,
      details?.voteAverage,
      details?.voteCount,
      tappedCard?.voteAverage,
      tappedCard?.voteCount,
      result.voteAverage,
      result.voteCount,
    ],
  );

  const jellyseerrTimingId =
    numericId !== undefined ? `${mediaType}:${numericId}` : undefined;
  useNavTimingStage(
    "jellyseerr",
    jellyseerrTimingId,
    "content",
    Boolean(displayTitle || details || tappedCard),
  );
  useNavTimingStage("jellyseerr", jellyseerrTimingId, "full", Boolean(details));

  // Strictly gated on server `details` (Plan 5.3 Rule 8: never submit from tappedCard.mediaInfo).
  const [canRequest, hasAdvancedRequestPermission] =
    useJellyseerrCanRequest(details);

  // Feed `details?.mediaInfo ?? tappedCard?.mediaInfo` so TitleClient.detail() runs in parallel.
  const rawMediaInfo = details?.mediaInfo ?? tappedCard?.mediaInfo;
  const title = useMemo(
    () => ({
      id: numericId ?? 0,
      mediaType,
      mediaInfo: rawMediaInfo
        ? {
            status: rawMediaInfo.status ?? undefined,
            mediaType: rawMediaInfo.mediaType,
          }
        : undefined,
    }),
    [numericId, mediaType, rawMediaInfo],
  );
  const titleItems = useMemo(() => [title], [title]);
  const progressFor = useTitleProgress(titleItems, "detail");
  const status = useTitleStatus(progressFor(title), canRequest);

  const canManageRequests = useMemo(() => {
    if (!jellyseerrUser) return false;
    return hasPermission(
      Permission.MANAGE_REQUESTS,
      jellyseerrUser.permissions,
    );
  }, [jellyseerrUser]);

  const pendingRequest = useMemo(() => {
    return details?.mediaInfo?.requests?.find(
      (r: MediaRequest) => r.status === MediaRequestStatus.PENDING,
    );
  }, [details]);

  const handleApproveRequest = useCallback(async () => {
    if (!pendingRequest?.id) return;

    try {
      await jellyseerrApi?.approveRequest(pendingRequest.id);
      toast.success(t("jellyseerr.toasts.request_approved"));
      refetch();
    } catch (error) {
      toast.error(t("jellyseerr.toasts.failed_to_approve_request"));
      console.error("Failed to approve request:", error);
    }
  }, [jellyseerrApi, pendingRequest, refetch, t]);

  const handleDeclineRequest = useCallback(async () => {
    if (!pendingRequest?.id) return;

    try {
      await jellyseerrApi?.declineRequest(pendingRequest.id);
      toast.success(t("jellyseerr.toasts.request_declined"));
      refetch();
    } catch (error) {
      toast.error(t("jellyseerr.toasts.failed_to_decline_request"));
      console.error("Failed to decline request:", error);
    }
  }, [jellyseerrApi, pendingRequest, refetch, t]);

  const setRequestBody = useCallback((body: MediaRequestBody) => {
    _setRequestBody(body);
    setAdvancedModalMounted(true);
    setAdvancedModalOpen(true);
  }, []);

  useEffect(() => {
    if (advancedModalMounted && advancedModalOpen && requestBody) {
      advancedReqModalRef.current?.present?.();
    }
  }, [advancedModalMounted, advancedModalOpen, requestBody]);

  useEffect(() => {
    if (seasonSheetMounted && pendingSeasonsRef.current) {
      const selected = pendingSeasonsRef.current;
      pendingSeasonsRef.current = null;
      seasonSheetRef.current?.present(selected);
    }
  }, [seasonSheetMounted]);

  // Season rows for the request sheets: TMDB seasons without specials, with the Seerr status of
  // each (available / requested ones are shown but not selectable).
  const requestSeasons: RequestSeason[] | undefined = useMemo(
    () =>
      mediaType === MediaType.TV && (details as TvDetails | undefined)?.seasons
        ? requestSeasonsFor(details as TvDetails)
        : undefined,
    [details, mediaType],
  );

  // A show's Request button, Request all and a season's Request badge all open the season
  // picker (the advanced sheet for those who may pick quality and folder); nothing is sent
  // until Submit.
  const openSeasonPicker = useCallback(
    (start: SeasonPickerStart) => {
      if (numericId === undefined) return;
      const selected = initialSeasonSelection(requestSeasons ?? [], start);
      if (hasAdvancedRequestPermission) {
        setRequestBody({
          mediaId: numericId,
          mediaType: MediaType.TV,
          tvdbId: details?.externalIds?.tvdbId,
          seasons: selected,
        });
        return;
      }
      if (seasonSheetMounted) {
        seasonSheetRef.current?.present(selected);
      } else {
        pendingSeasonsRef.current = selected;
        setSeasonSheetMounted(true);
      }
    },
    [
      numericId,
      requestSeasons,
      hasAdvancedRequestPermission,
      setRequestBody,
      details,
      seasonSheetMounted,
    ],
  );

  const request = useCallback(async () => {
    if (numericId === undefined) return;
    if (mediaType === MediaType.TV) {
      openSeasonPicker("none");
      return;
    }
    const body: MediaRequestBody = {
      mediaId: numericId,
      mediaType: mediaType!,
      tvdbId: details?.externalIds?.tvdbId,
    };

    if (hasAdvancedRequestPermission) {
      setRequestBody(body);
      return;
    }

    submit(body, {
      title: displayTitle,
      posterUrl: posterUri,
      year: displayYear,
    })
      .then(() => refetch())
      .catch(toastSubmitError);
  }, [
    numericId,
    submit,
    posterUri,
    displayYear,
    details,
    hasAdvancedRequestPermission,
    displayTitle,
    refetch,
    mediaType,
    openSeasonPicker,
    setRequestBody,
  ]);

  const accent = jellyseerrTypeAccent(mediaType);

  // Only for a verified session: never another member's requests (plan 5.3 rule 3).
  const ownRequest = useMemo(
    () =>
      queue.verified
        ? ownRequestForTitle(queue.items, mediaType, numericId ?? null)
        : null,
    [queue.verified, queue.items, mediaType, numericId],
  );

  const isAnime = useMemo(
    () =>
      (details?.keywords?.some((k) => k.id === ANIME_KEYWORD_ID) || false) &&
      mediaType === MediaType.TV,
    [details, mediaType],
  );

  const genreNames = useMemo(
    () => details?.genres?.map((g) => g.name) ?? EMPTY_GENRES,
    [details?.genres],
  );

  const hasTrailer = useMemo(
    () =>
      Boolean(
        details?.relatedVideos?.some((v) => v.type === "Trailer" && v.url),
      ),
    [details],
  );

  useStackHeaderRight(
    hasTrailer && details ? () => <ItemActions item={details} /> : undefined,
    [hasTrailer, details],
  );

  const prefetchLibraryTarget = useCallback(
    (itemId: string, isTv: boolean) => {
      if (isOffline || Platform.isTV || !onlineManager.isOnline()) return;
      const api = store.get(apiAtom);
      const user = store.get(userAtom);
      if (!api || !user?.Id) return;
      let rememberedSeasonIndex: number | undefined;
      if (isTv) {
        const raw = store.get(seasonIndexAtom)?.[itemId];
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
          Id: itemId,
          Type: isTv ? "Series" : "Movie",
          Name: displayTitle || undefined,
        },
        {
          isOffline: false,
          isTV: false,
          rememberedSeasonIndex,
        },
      );
    },
    [displayTitle, isOffline, queryClient, store],
  );

  const rootStyle = useMemo(
    () =>
      insets.left === 0 && insets.right === 0
        ? ROOT_STAGE_STYLE
        : {
            flex: 1,
            backgroundColor: NeonBoard.stage,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
    [insets.left, insets.right],
  );

  const headerImage = useMemo(
    () => (
      <View>
        {backdropSource ? (
          <Image
            cachePolicy='memory-disk'
            recyclingKey={backdropUri}
            priority='high'
            decodeFormat={ANDROID_DECODE_FORMAT}
            transition={0}
            style={FULL_IMAGE_STYLE}
            source={backdropSource}
          />
        ) : (
          <View style={BACKDROP_FALLBACK_STYLE}>
            <Feather name='image' size={24} color={NeonBoard.low} />
          </View>
        )}
      </View>
    ),
    [backdropSource, backdropUri],
  );

  const blockingInitialLoad = !details && isLoading;
  const LazyRequestModal =
    hasAdvancedRequestPermission &&
    advancedModalMounted &&
    numericId !== undefined
      ? getRequestModal()
      : null;
  const LazyRequestSeasonsSheet =
    mediaType === MediaType.TV && numericId !== undefined && seasonSheetMounted
      ? getRequestSeasonsSheet()
      : null;

  return (
    <View style={rootStyle}>
      <ParallaxScrollView
        className='flex-1 opacity-100'
        headerHeight={300}
        headerImage={headerImage}
      >
        <View style={STAGE_BG_STYLE}>
          <View style={SECTIONS_STACK_STYLE}>
            <View style={CONTENT_GUTTER_STYLE}>
              <View style={HEADER_ROW_STYLE}>
                <View style={FLEX_ONE_STYLE}>
                  <JellyserrRatings
                    result={ratingsResult}
                    mediaType={mediaType}
                  />
                  <Text variant='eyebrow' accent={accent} numberOfLines={1}>
                    {`${t("search.discover")} · ${
                      mediaType === MediaType.MOVIE
                        ? t("search.movies")
                        : t("search.series")
                    }`}
                  </Text>
                  <Text
                    selectable
                    variant='display'
                    numberOfLines={3}
                    style={TITLE_STYLE}
                  >
                    {displayTitle}
                  </Text>
                  {displayYear !== undefined ? (
                    <Text variant='meta' muted style={YEAR_STYLE}>
                      {displayYear}
                    </Text>
                  ) : null}
                </View>
                <View style={POSTER_FRAME_STYLE}>
                  {posterSource ? (
                    <Image
                      style={FULL_IMAGE_STYLE}
                      cachePolicy='memory-disk'
                      recyclingKey={posterUri}
                      decodeFormat={ANDROID_DECODE_FORMAT}
                      transition={0}
                      contentFit='cover'
                      source={posterSource}
                    />
                  ) : null}
                </View>
              </View>
              <View>
                <GenreTags accent={accent} genres={genreNames} />
              </View>
              {status && (!blockingInitialLoad || !!ownRequest) && (
                <TitleNotice
                  status={ownRequest ? { ...status, blocked: false } : status}
                />
              )}
              {ownRequest ? (
                // The member's own verified request renders immediately without waiting for `details`.
                // Opens the library title when ready, otherwise the queue on that row (plan 5.8).
                <Button
                  accent={sectionAccent("requests")}
                  onPress={() => {
                    const action = titleStageAction(ownRequest);
                    if (action.kind === "queue") {
                      openRequestRow(action.requestId);
                      return;
                    }
                    const inRequests = itemOrigin === "(requests)";
                    const isTv = ownRequest.request.type === "tv";
                    markNavStart(isTv ? "series" : "item", action.itemId);
                    prefetchLibraryTarget(action.itemId, isTv);
                    router.push(
                      isTv
                        ? {
                            pathname: inRequests
                              ? "/(auth)/(tabs)/(requests)/series/[id]"
                              : "/(auth)/(tabs)/(search)/series/[id]",
                            params: { id: action.itemId },
                          }
                        : {
                            pathname: inRequests
                              ? "/(auth)/(tabs)/(requests)/items/page"
                              : "/(auth)/(tabs)/(search)/items/page",
                            params: { id: action.itemId },
                          },
                    );
                  }}
                  style={ACTION_BUTTON_STYLE}
                  iconLeft={
                    <Feather
                      name={
                        titleStageAction(ownRequest).kind === "library"
                          ? "play"
                          : "inbox"
                      }
                      size={18}
                      color={NeonBoard.onAccent}
                    />
                  }
                >
                  {status
                    ? t(
                        titleStageAction(ownRequest).kind === "library"
                          ? "common.play"
                          : "request_status.card.view_requests",
                      )
                    : t(
                        ownRequest.stage.label.key,
                        ownRequest.stage.label.params,
                      )}
                </Button>
              ) : blockingInitialLoad ? (
                <Button
                  loading={true}
                  disabled={true}
                  accent={sectionAccent("requests")}
                  style={ACTION_BUTTON_STYLE}
                />
              ) : canRequest ? (
                <Button
                  accent={sectionAccent("requests")}
                  onPress={request}
                  disabled={submitting}
                  style={ACTION_BUTTON_STYLE}
                  iconLeft={
                    <Feather
                      name='inbox'
                      size={18}
                      color={NeonBoard.onAccent}
                    />
                  }
                >
                  {submitting
                    ? t("request_status.submission.submitting")
                    : t("jellyseerr.request_button")}
                </Button>
              ) : (
                details?.mediaInfo?.jellyfinMediaId && (
                  <View style={ACTION_ROW_STYLE}>
                    {!Platform.isTV && (
                      <Button
                        variant='border'
                        color='white'
                        style={FLEX_ONE_STYLE}
                        onPress={() => setIssueModalOpenNonce((n) => n + 1)}
                        iconLeft={
                          <Feather
                            name='alert-triangle'
                            size={18}
                            color={NeonBoard.text}
                          />
                        }
                      >
                        {t("jellyseerr.report_issue_button")}
                      </Button>
                    )}
                    <Button
                      accent={accent}
                      style={FLEX_ONE_STYLE}
                      onPress={() => {
                        // Opened from the Requests tab, the library title stays
                        // inside it; from any other tab, Search as before.
                        const inRequests = itemOrigin === "(requests)";
                        const mediaId = details?.mediaInfo.jellyfinMediaId;
                        if (mediaId) {
                          const isTv = mediaType !== MediaType.MOVIE;
                          markNavStart(isTv ? "series" : "item", mediaId);
                          prefetchLibraryTarget(mediaId, isTv);
                        }
                        router.push({
                          pathname:
                            mediaType === MediaType.MOVIE
                              ? inRequests
                                ? "/(auth)/(tabs)/(requests)/items/page"
                                : "/(auth)/(tabs)/(search)/items/page"
                              : inRequests
                                ? "/(auth)/(tabs)/(requests)/series/[id]"
                                : "/(auth)/(tabs)/(search)/series/[id]",
                          params: { id: mediaId },
                        });
                      }}
                      iconLeft={
                        <Feather
                          name='play'
                          size={18}
                          color={NeonBoard.onAccent}
                        />
                      }
                    >
                      {t("common.play")}
                    </Button>
                  </View>
                )
              )}
              {canManageRequests && pendingRequest && (
                <View style={MANAGE_STACK_STYLE}>
                  <View style={MANAGE_ROW_STYLE}>
                    <Button
                      variant='border'
                      accent={NeonBoard.green}
                      style={FLEX_ONE_STYLE}
                      onPress={handleApproveRequest}
                      iconLeft={
                        <Feather
                          name='check'
                          size={18}
                          color={NeonBoard.green}
                        />
                      }
                    >
                      {t("jellyseerr.approve")}
                    </Button>
                    <Button
                      variant='border'
                      color='red'
                      style={FLEX_ONE_STYLE}
                      onPress={handleDeclineRequest}
                      iconLeft={
                        <Feather name='x' size={18} color={NeonBoard.red} />
                      }
                    >
                      {t("jellyseerr.decline")}
                    </Button>
                  </View>
                </View>
              )}
              <OverviewText text={displayOverview} className='mt-4' />
            </View>

            {showBelowFold && (
              <>
                {mediaType === MediaType.TV && (
                  <JellyseerrSeasons
                    isLoading={blockingInitialLoad}
                    details={details as TvDetails}
                    seasons={requestSeasons ?? EMPTY_SEASONS}
                    onRequestSeasons={openSeasonPicker}
                  />
                )}
                <DetailFacts style={DETAIL_FACTS_STYLE} details={details} />
                <Cast details={details} />
              </>
            )}
          </View>
        </View>
      </ParallaxScrollView>
      {LazyRequestModal && numericId !== undefined && (
        <LazyRequestModal
          ref={advancedReqModalRef}
          isOpen={advancedModalOpen}
          requestBody={requestBody}
          title={displayTitle}
          id={numericId}
          type={mediaType}
          seasons={requestSeasons}
          isAnime={isAnime}
          onRequested={() => {
            _setRequestBody(undefined);
            setAdvancedModalOpen(false);
            advancedReqModalRef?.current?.close();
            refetch();
          }}
          onDismiss={() => {
            _setRequestBody(undefined);
            setAdvancedModalOpen(false);
          }}
        />
      )}
      {LazyRequestSeasonsSheet && numericId !== undefined && (
        <LazyRequestSeasonsSheet
          ref={seasonSheetRef}
          mediaId={numericId}
          tvdbId={details?.externalIds?.tvdbId}
          title={displayTitle}
          posterUrl={posterUri}
          year={displayYear}
          seasons={requestSeasons ?? EMPTY_SEASONS}
          onRequested={() => refetch()}
        />
      )}
      {!Platform.isTV && issueModalOpenNonce > 0 && (
        // Lazily mounted on first Report Issue press (also keeps TV untouched).
        <ReportIssueSheet
          sheetRef={bottomSheetModalRef}
          jellyseerrApi={jellyseerrApi}
          mediaInfoId={details?.mediaInfo?.id}
          openNonce={issueModalOpenNonce}
        />
      )}
    </View>
  );
};

// Platform-conditional page component
const Page: React.FC = () => {
  if (Platform.isTV && TVJellyseerrPage) {
    return <TVJellyseerrPage />;
  }
  return <MobilePage />;
};

export default Page;
