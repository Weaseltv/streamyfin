import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useAtomValue } from "jotai";
import uniqBy from "lodash/uniqBy";
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import CountryFlag from "react-native-country-flag";
import Animated from "react-native-reanimated";
import { useNearScreen } from "@/components/common/NearScreen";
import { Text } from "@/components/common/Text";
import { jellyseerrUserAtom } from "@/hooks/useJellyseerr";
import { ANIME_KEYWORD_ID } from "@/utils/jellyseerr/server/api/themoviedb/constants";
import type { TmdbRelease } from "@/utils/jellyseerr/server/api/themoviedb/interfaces";
import type { MovieDetails } from "@/utils/jellyseerr/server/models/Movie";
import type { TvDetails } from "@/utils/jellyseerr/server/models/Tv";
import { dayAsLocalDate } from "@/utils/requestStatus/release";

interface Release {
  certification: string;
  iso_639_1?: string;
  note?: string;
  release_date: string;
  type: number;
}

export const dateOpts: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "long",
  day: "numeric",
};

const PLACEHOLDER_STYLE = { minHeight: 160 } as const;
const dateFormatCache = new Map<string, Intl.DateTimeFormat>();
const currencyFormatCache = new Map<string, Intl.NumberFormat>();

/** Every date here is a calendar day, so it must not move with the time zone. */
function formatDate(value: string, localeTag: string): string {
  const day = dayAsLocalDate(value);
  try {
    let fmt = dateFormatCache.get(localeTag);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat(localeTag, dateOpts);
      dateFormatCache.set(localeTag, fmt);
    }
    return fmt.format(day);
  } catch {
    return day.toLocaleDateString(localeTag, dateOpts);
  }
}

function formatUsd(amount: number, localeTag: string): string {
  try {
    let fmt = currencyFormatCache.get(localeTag);
    if (!fmt) {
      fmt = new Intl.NumberFormat(localeTag, {
        style: "currency",
        currency: "USD",
      });
      currencyFormatCache.set(localeTag, fmt);
    }
    return fmt.format(amount);
  } catch {
    return amount.toLocaleString(localeTag, {
      style: "currency",
      currency: "USD",
    });
  }
}

const Facts: React.FC<
  { title: string; facts?: string[] | React.ReactNode[] } & ViewProps
> = ({ title, facts, ...props }) =>
  facts &&
  facts?.length > 0 && (
    <View className='flex flex-col justify-between py-2' {...props}>
      <Text className='font-bold text-start'>{title}</Text>

      <View className='flex flex-col items-end'>
        {facts.map((f, idx) =>
          typeof f === "string" ? <Text key={idx}>{f}</Text> : f,
        )}
      </View>
    </View>
  );

const Fact: React.FC<{ title: string; fact?: string | null } & ViewProps> = ({
  title,
  fact,
  ...props
}) => fact && <Facts title={title} facts={[fact]} {...props} />;

const DetailFacts: React.FC<
  { details?: MovieDetails | TvDetails } & ViewProps
> = memo(function DetailFacts({ details, className, ...props }) {
  const jellyseerrUser = useAtomValue(jellyseerrUserAtom);
  const region = jellyseerrUser?.settings?.discoverRegion || "US";
  const locale = jellyseerrUser?.settings?.locale || "en";
  const localeTag = `${locale}-${region}`;
  const { t } = useTranslation();

  const hasDetails = Boolean(details);
  const { ref, onLayout, near } = useNearScreen(hasDetails);
  const shouldRender = hasDetails && (near || Platform.isTV);

  const releases = useMemo(
    () =>
      shouldRender
        ? ((details as MovieDetails)?.releases?.results?.find(
            (r: TmdbRelease) => r.iso_3166_1 === region,
          )?.release_dates as TmdbRelease["release_dates"])
        : undefined,
    [details, region, shouldRender],
  );

  // Release date types:
  // 1. Premiere
  // 2. Theatrical (limited)
  // 3. Theatrical
  // 4. Digital
  // 5. Physical
  // 6. TV
  const filteredReleases = useMemo(
    () =>
      shouldRender
        ? uniqBy(
            releases?.filter((r: Release) => r.type > 2 && r.type < 6),
            "type",
          )
        : undefined,
    [releases, shouldRender],
  );

  const firstAirDate = useMemo(() => {
    if (!shouldRender) return undefined;
    const firstAirDate = (details as TvDetails)?.firstAirDate;
    if (firstAirDate) {
      return formatDate(firstAirDate, localeTag);
    }
  }, [details, localeTag, shouldRender]);

  const nextAirDate = useMemo(() => {
    if (!shouldRender) return undefined;
    const firstAirDate = (details as TvDetails)?.firstAirDate;
    const nextAirDate = (details as TvDetails)?.nextEpisodeToAir?.airDate;
    if (nextAirDate && firstAirDate !== nextAirDate) {
      return formatDate(nextAirDate, localeTag);
    }
  }, [details, localeTag, shouldRender]);

  const revenue = useMemo(() => {
    if (!shouldRender) return undefined;
    const amount = (details as MovieDetails)?.revenue;
    return typeof amount === "number"
      ? formatUsd(amount, localeTag)
      : undefined;
  }, [details, localeTag, shouldRender]);

  const budget = useMemo(() => {
    if (!shouldRender) return undefined;
    const amount = (details as MovieDetails)?.budget;
    return typeof amount === "number"
      ? formatUsd(amount, localeTag)
      : undefined;
  }, [details, localeTag, shouldRender]);

  const streamingProviders = useMemo(
    () =>
      shouldRender
        ? details?.watchProviders?.find(
            (provider) => provider.iso_3166_1 === region,
          )?.flatrate
        : undefined,
    [details, region, shouldRender],
  );

  const networks = useMemo(
    () => (shouldRender ? (details as TvDetails)?.networks : undefined),
    [details, shouldRender],
  );

  const spokenLanguage = useMemo(
    () =>
      shouldRender
        ? details?.spokenLanguages?.find(
            (lng) => lng.iso_639_1 === details.originalLanguage,
          )?.name
        : undefined,
    [details, shouldRender],
  );

  if (!hasDetails) return null;

  if (!shouldRender) {
    return (
      <Animated.View
        ref={ref}
        onLayout={onLayout}
        collapsable={false}
        style={PLACEHOLDER_STYLE}
      />
    );
  }

  return (
    <Animated.View
      ref={ref}
      onLayout={onLayout}
      collapsable={false}
      className='p-4'
    >
      <Text className='text-lg font-bold'>{t("jellyseerr.details")}</Text>
      <View
        className={`${className} flex flex-col justify-center divide-y-2 divide-neutral-800`}
        {...props}
      >
        <Fact title={t("jellyseerr.status")} fact={details?.status} />
        <Fact
          title={t("jellyseerr.original_title")}
          fact={(details as TvDetails)?.originalName}
        />
        {details?.keywords?.some(
          (keyword) => keyword.id === ANIME_KEYWORD_ID,
        ) && <Fact title={t("jellyseerr.series_type")} fact='Anime' />}
        <Facts
          title={t("jellyseerr.release_dates")}
          facts={filteredReleases?.map?.((r: Release, idx) => (
            <View key={idx} className='flex flex-row space-x-2 items-center'>
              {r.type === 3 ? (
                // Theatrical
                <Ionicons name='ticket' size={16} color='white' />
              ) : r.type === 4 ? (
                // Digital
                <Ionicons name='cloud' size={16} color='white' />
              ) : (
                // Physical
                <MaterialCommunityIcons
                  name='record-circle-outline'
                  size={16}
                  color='white'
                />
              )}
              <Text>{formatDate(r.release_date, localeTag)}</Text>
            </View>
          ))}
        />
        <Fact title={t("jellyseerr.first_air_date")} fact={firstAirDate} />
        <Fact title={t("jellyseerr.next_air_date")} fact={nextAirDate} />
        <Fact title={t("jellyseerr.revenue")} fact={revenue} />
        <Fact title={t("jellyseerr.budget")} fact={budget} />
        <Fact title={t("jellyseerr.original_language")} fact={spokenLanguage} />
        <Facts
          title={t("jellyseerr.production_country")}
          facts={details?.productionCountries?.map((n, idx) => (
            <View key={idx} className='flex flex-row items-center space-x-2'>
              <CountryFlag isoCode={n.iso_3166_1} size={10} />
              <Text>{n.name}</Text>
            </View>
          ))}
        />
        <Facts
          title={t("jellyseerr.studios")}
          facts={uniqBy(details?.productionCompanies, "name")?.map(
            (n) => n.name,
          )}
        />
        <Facts
          title={t("jellyseerr.network")}
          facts={networks?.map((n) => n.name)}
        />
        <Facts
          title={t("jellyseerr.currently_streaming_on")}
          facts={streamingProviders?.map((s) => s.name)}
        />
      </View>
    </Animated.View>
  );
});

export default DetailFacts;
