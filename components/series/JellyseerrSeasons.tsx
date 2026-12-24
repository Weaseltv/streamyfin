import { Feather } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { t } from "i18next";
import { useAtomValue } from "jotai";
import orderBy from "lodash/orderBy";
import type React from "react";
import { Fragment, memo, useCallback, useMemo, useState } from "react";
import { Platform, View } from "react-native";
import { Badge } from "@/components/Badge";
import { HorizontalScroll } from "@/components/common/HorizontalScroll";
import { LoadingLine } from "@/components/common/LoadingLine";
import { SectionHeader } from "@/components/common/SectionHeader";
import { Image } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import { dateOpts } from "@/components/jellyseerr/DetailFacts";
import JellyseerrStatusIcon from "@/components/jellyseerr/JellyseerrStatusIcon";
import { SeasonRow } from "@/components/jellyseerr/RequestModal";
import { NeonBoard, sectionAccent } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import {
  type JellyseerrImageProxyFn,
  jellyseerrApiAtom,
  jellyseerrUserAtom,
  SEERR_IMAGE_SIZES,
} from "@/hooks/useJellyseerr";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import { phoneSignal } from "@/utils/query/phoneSignal";
import {
  isSeasonPickable,
  type RequestSeason,
  type SeasonPickerStart,
} from "@/utils/requestSeasons";
import { dayAsLocalDate, isUpcomingDay } from "@/utils/requestStatus/release";

const ACCENT = sectionAccent("requests");
const SEASON_STALE_MS = 10 * 60 * 1000;

const JellyseerrSeasonEpisodes: React.FC<{
  details: TvDetails;
  seasonNumber: number;
}> = ({ details, seasonNumber }) => {
  const jellyseerrApi = useAtomValue(jellyseerrApiAtom);
  const jellyseerrUser = useAtomValue(jellyseerrUserAtom);
  const region = jellyseerrUser?.settings?.discoverRegion || "US";
  const locale = jellyseerrUser?.settings?.locale || "en";

  const imageProxy = useMemo<JellyseerrImageProxyFn | undefined>(
    () =>
      jellyseerrApi
        ? (path, filter, width, quality) =>
            jellyseerrApi.imageProxy(path, filter, width, quality)
        : undefined,
    [jellyseerrApi],
  );

  const { data: seasonWithEpisodes, isLoading } = useQuery({
    queryKey: ["jellyseerr", details.id, "season", seasonNumber],
    queryFn: async (ctx) =>
      jellyseerrApi?.tvSeason(
        details.id,
        seasonNumber,
        phoneSignal(ctx, Platform.isTV),
      ),
    staleTime: SEASON_STALE_MS,
    enabled:
      !!jellyseerrApi &&
      details.seasons.filter((s) => s.seasonNumber !== 0).length > 0,
  });

  const renderEpisode = useCallback(
    (item: any, index: number) => (
      <RenderItem
        key={item?.id ?? index}
        item={item}
        imageProxy={imageProxy}
        locale={locale}
        region={region}
      />
    ),
    [imageProxy, locale, region],
  );

  return (
    <HorizontalScroll
      horizontal
      loading={isLoading}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{
        paddingHorizontal: Sizes.gutter,
        paddingVertical: 10,
      }}
      data={seasonWithEpisodes?.episodes}
      keyExtractor={(item) => item.id.toString()}
      renderItem={renderEpisode}
    />
  );
};

/** A 150×84 episode thumb with the S:E line, the title and a short overview. */
const RenderItem = memo(function RenderItem({
  item,
  imageProxy,
  locale,
  region,
}: {
  item: any;
  imageProxy?: JellyseerrImageProxyFn;
  locale: string;
  region: string;
}) {
  const [imageError, setImageError] = useState(false);

  const stillUri = useMemo(
    () =>
      item?.stillPath
        ? imageProxy?.(
            item.stillPath,
            SEERR_IMAGE_SIZES.still.filter,
            SEERR_IMAGE_SIZES.still.width,
          )
        : undefined,
    [imageProxy, item?.stillPath],
  );

  const upcomingAirDate = useMemo(() => {
    const airDate = item.airDate;
    if (isUpcomingDay(airDate, Date.now())) {
      return dayAsLocalDate(airDate).toLocaleDateString(
        `${locale}-${region}`,
        dateOpts,
      );
    }
  }, [item.airDate, locale, region]);

  const box = Sizes.thumbSmall;

  return (
    <View style={{ width: box.w }}>
      <View
        style={{
          width: box.w,
          height: box.h,
          borderWidth: 1,
          borderColor: NeonBoard.line,
          backgroundColor: NeonBoard.card2,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {!imageError && stillUri ? (
          <Image
            id={item.id}
            recyclingKey={stillUri}
            transition={0}
            source={{ uri: stillUri }}
            cachePolicy={"memory-disk"}
            contentFit='cover'
            style={{ width: "100%", height: "100%" }}
            onError={(_e) => {
              setImageError(true);
            }}
          />
        ) : (
          <Feather name='image' size={22} color={NeonBoard.low} />
        )}
        {upcomingAirDate && (
          <Badge
            text={upcomingAirDate}
            tint={NeonBoard.warn}
            style={{ position: "absolute", bottom: 6, right: 6 }}
          />
        )}
      </View>
      <View style={{ marginTop: 6 }}>
        <Text variant='cardTitle' numberOfLines={1}>
          {item.name}
        </Text>
        <Text variant='meta' muted numberOfLines={1}>
          {`S${item.seasonNumber}:E${item.episodeNumber}`}
        </Text>
        {item.overview ? (
          <Text
            variant='caption'
            numberOfLines={3}
            style={{ color: NeonBoard.low, marginTop: 2 }}
          >
            {item.overview}
          </Text>
        ) : null}
      </View>
    </View>
  );
});

const JellyseerrSeasons: React.FC<{
  isLoading: boolean;
  details?: TvDetails;
  /** The show's seasons without specials, with their status (`requestSeasonsFor`). */
  seasons: RequestSeason[];
  /** Opens the season picker: everything pickable ticked, or one season. */
  onRequestSeasons: (start: SeasonPickerStart) => void;
}> = ({ isLoading, details, seasons, onRequestSeasons }) => {
  const [seasonStates, setSeasonStates] = useState<{ [key: number]: boolean }>(
    {},
  );
  const anyPickable = useMemo(() => seasons.some(isSeasonPickable), [seasons]);
  const orderedSeasons = useMemo(
    () => orderBy(seasons, "seasonNumber", "desc"),
    [seasons],
  );

  if (!details) return null;

  const header = (
    <SectionHeader
      title={t("item_card.seasons")}
      accent={ACCENT}
      count={isLoading ? undefined : seasons.length}
      actionLabel={
        !isLoading && anyPickable ? t("jellyseerr.request_all") : undefined
      }
      onPressAction={() => onRequestSeasons("all")}
    />
  );

  if (isLoading)
    return (
      <View>
        {header}
        <LoadingLine accent={ACCENT} />
      </View>
    );

  return (
    <View>
      {header}
      {orderedSeasons.map((season) => {
        const canRequest = isSeasonPickable(season);
        const expanded = !!seasonStates?.[season.seasonNumber];
        return (
          <Fragment key={season.seasonNumber}>
            <SeasonRow
              season={{
                seasonNumber: season.seasonNumber,
                episodeCount: season.episodeCount,
                status: season.status,
              }}
              leading={
                <Feather
                  name={expanded ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={NeonBoard.low}
                  style={{ marginRight: 12 }}
                />
              }
              onToggle={() =>
                setSeasonStates((prevState) => ({
                  ...prevState,
                  [season.seasonNumber]: !prevState?.[season.seasonNumber],
                }))
              }
              right={
                <JellyseerrStatusIcon
                  onPress={
                    canRequest
                      ? () => onRequestSeasons(season.seasonNumber)
                      : undefined
                  }
                  mediaStatus={season.status}
                  showRequestIcon={canRequest}
                  releaseDay={season.airDate}
                />
              }
            />
            {expanded && (
              <JellyseerrSeasonEpisodes
                details={details}
                seasonNumber={season.seasonNumber}
              />
            )}
          </Fragment>
        );
      })}
    </View>
  );
};

export default memo(JellyseerrSeasons);
