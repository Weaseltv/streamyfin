import { Feather } from "@expo/vector-icons";
import { onlineManager, useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useAtomValue } from "jotai";
import orderBy from "lodash/orderBy";
import uniqBy from "lodash/uniqBy";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { Button } from "@/components/Button";
import { Image } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import ParallaxSlideShow from "@/components/jellyseerr/ParallaxSlideShow";
import { Loader } from "@/components/Loader";
import { OverviewText } from "@/components/OverviewText";
import JellyseerrPoster from "@/components/posters/JellyseerrPoster";
import { NeonBoard } from "@/constants/Colors";
import { Freshness } from "@/constants/queryFreshness";
import {
  jellyseerrApiAtom,
  jellyseerrUserAtom,
  SEERR_IMAGE_SIZES,
} from "@/hooks/useJellyseerr";
import { useTitleProgress } from "@/hooks/useTitleProgress";
import type { PersonCreditCast } from "@/utils/jellyseerr/server/models/Person";
import { useNavTimingStage } from "@/utils/navTiming";
import { phoneSignal } from "@/utils/query/phoneSignal";
import { useTappedSeerrPerson } from "@/utils/tappedSeerrCard";

const MAX_BACKDROPS = 10;

export default function JellyseerrPersonPage() {
  const local = useLocalSearchParams();
  const { t } = useTranslation();

  const jellyseerrApi = useAtomValue(jellyseerrApiAtom);
  const jellyseerrUser = useAtomValue(jellyseerrUserAtom);
  const region = jellyseerrUser?.settings?.discoverRegion || "US";
  const locale = jellyseerrUser?.settings?.locale || "en";

  const { personId, card: cardParam } = local as {
    personId: string;
    card?: string | string[];
  };

  const tappedPerson = useTappedSeerrPerson(
    personId,
    cardParam,
    !Platform.isTV && onlineManager.isOnline(),
  );

  const details = useQuery({
    queryKey: [
      "jellyseerr",
      "person",
      jellyseerrApi?.axios.defaults.baseURL,
      personId,
      "details",
    ],
    queryFn: (ctx) =>
      jellyseerrApi!.personDetails(personId, phoneSignal(ctx, Platform.isTV)),
    enabled: !!jellyseerrApi && !!personId,
    staleTime: Freshness.person,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const credits = useQuery({
    queryKey: [
      "jellyseerr",
      "person",
      jellyseerrApi?.axios.defaults.baseURL,
      personId,
      "credits",
    ],
    queryFn: (ctx) =>
      jellyseerrApi!.personCombinedCredits(
        personId,
        phoneSignal(ctx, Platform.isTV),
      ),
    enabled: !!jellyseerrApi && !!personId,
    // Request and availability badges, so not kept as long as the bio
    staleTime: Freshness.default,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  useNavTimingStage(
    "jellyseerr-person",
    personId,
    "content",
    Boolean(details.data || tappedPerson),
  );
  useNavTimingStage(
    "jellyseerr-person",
    personId,
    "full",
    Boolean(details.data && credits.data),
  );

  const displayName = details.data?.name ?? tappedPerson?.name;
  const profilePath = details.data?.profilePath ?? tappedPerson?.profilePath;
  const portrait = useMemo(() => {
    if (profilePath && jellyseerrApi) {
      return jellyseerrApi.imageProxy(
        profilePath,
        SEERR_IMAGE_SIZES.portrait.filter,
        SEERR_IMAGE_SIZES.portrait.width,
      );
    }
    return tappedPerson?.posterSrc;
  }, [profilePath, jellyseerrApi, tappedPerson?.posterSrc]);

  const [failedPortrait, setFailedPortrait] = useState<string>();

  const castedRoles: PersonCreditCast[] = useMemo(
    () =>
      uniqBy(
        orderBy(credits.data?.cast, ["voteCount", "voteAverage"], "desc"),
        "id",
      ),
    [credits.data],
  );
  const progressFor = useTitleProgress(castedRoles);
  const backdrops = useMemo(
    () =>
      jellyseerrApi
        ? castedRoles
            .filter((c) => !!c.backdropPath)
            .slice(0, MAX_BACKDROPS)
            .map((c) =>
              jellyseerrApi.imageProxy(
                c.backdropPath,
                SEERR_IMAGE_SIZES.backdrop.filter,
                SEERR_IMAGE_SIZES.backdrop.width,
              ),
            )
        : [],
    [jellyseerrApi, castedRoles],
  );

  const keyExtractor = useCallback(
    (item: PersonCreditCast) => item.id.toString(),
    [],
  );
  const handleRetryCredits = useCallback(() => {
    void credits.refetch();
  }, [credits.refetch]);
  const renderRole = useCallback(
    (item: PersonCreditCast, _index: number) => (
      <JellyseerrPoster progress={progressFor(item)} item={item} />
    ),
    [progressFor],
  );

  const logoElement = useMemo(
    () =>
      portrait && failedPortrait !== portrait ? (
        <Image
          recyclingKey={portrait}
          transition={0}
          source={{ uri: portrait }}
          cachePolicy='memory-disk'
          contentFit='cover'
          onError={() => setFailedPortrait(portrait)}
          style={{ width: 125, height: 125, borderRadius: 63 }}
        />
      ) : (
        <View
          style={{
            width: 125,
            height: 125,
            borderRadius: 63,
            backgroundColor: NeonBoard.card2,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Feather name='user' size={40} color={NeonBoard.mid} />
        </View>
      ),
    [portrait, failedPortrait],
  );

  const HeaderContent = useCallback(
    () => (
      <>
        {details.isPending && !tappedPerson && <Loader />}
        {details.isError && (
          <Button
            variant='border'
            loading={details.isFetching}
            onPress={() => details.refetch()}
          >
            {t("home.retry")}
          </Button>
        )}
        <Text className='font-bold text-2xl mb-1'>{displayName}</Text>
        {details.data &&
          (details.data.birthday || details.data.placeOfBirth) && (
            <Text className='opacity-50'>
              {t("jellyseerr.born")}{" "}
              {details.data.birthday &&
                new Date(details.data.birthday).toLocaleDateString(
                  `${locale}-${region}`,
                  {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  },
                )}{" "}
              | {details.data.placeOfBirth}
            </Text>
          )}
      </>
    ),
    [
      details.isPending,
      details.isError,
      details.isFetching,
      details.refetch,
      details.data,
      tappedPerson,
      displayName,
      locale,
      region,
      t,
    ],
  );

  const MainContent = useCallback(
    () => <OverviewText text={details.data?.biography} className='mt-4' />,
    [details.data?.biography],
  );

  return (
    <ParallaxSlideShow
      backdropIdentity={`personId:${jellyseerrApi?.axios.defaults.baseURL}:${personId}`}
      data={castedRoles}
      images={backdrops}
      listHeader={t("jellyseerr.appearances")}
      keyExtractor={keyExtractor}
      isLoading={credits.isPending}
      isFetching={credits.isFetching}
      isError={credits.isError}
      onRetry={handleRetryCredits}
      logo={logoElement}
      HeaderContent={HeaderContent}
      MainContent={MainContent}
      renderItem={renderRole}
    />
  );
}
