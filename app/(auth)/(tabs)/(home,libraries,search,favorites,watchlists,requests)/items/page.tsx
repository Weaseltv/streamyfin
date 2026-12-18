import { useLocalSearchParams } from "expo-router";
import { useAtomValue } from "jotai";
import type React from "react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { LoadingLine } from "@/components/common/LoadingLine";
import { Text } from "@/components/common/Text";
import { ItemContent } from "@/components/ItemContent";
import {
  KidItemContent,
  useKidTitleQuery,
} from "@/components/item/KidTitleContent";
import { TitleDetailsFailed } from "@/components/item/TitleDetailsPending";
import { useItemQuery } from "@/hooks/useItemQuery";
import { useTappedCard } from "@/hooks/useTappedCard";
import { userAtom } from "@/providers/JellyfinProvider";
import { OfflineModeProvider } from "@/providers/OfflineModeProvider";
import { useNavTimingStage } from "@/utils/navTiming";
import {
  ALL_DETAIL_ITEM_FIELDS,
  DETAIL_ITEM_FIELDS,
} from "@/utils/query/reusableItemMetadata";
import { titleDetailsState } from "@/utils/tappedCard";

const ItemContentSkeletonTV = Platform.isTV
  ? require("@/components/ItemContentSkeleton.tv").ItemContentSkeletonTV
  : null;

/**
 * Mounted ONLY when neither `item` nor `preview` is available (e.g. cold deep
 * link with no tapped card), so normal tapped opens pay zero skeleton/animation
 * mount cost.
 */
const ItemSkeletonOverlay: React.FC = () => (
  <View
    pointerEvents='none'
    className='absolute top-0 left-0 flex flex-col items-start h-screen w-screen z-50 bg-stage'
  >
    {Platform.isTV && ItemContentSkeletonTV ? (
      <ItemContentSkeletonTV />
    ) : (
      <View style={{ paddingHorizontal: 16, width: "100%" }}>
        <View className='h-56 bg-card mb-4 w-full' />
        <View className='h-3 bg-card2 mb-3 w-24' />
        <View className='h-8 bg-card2 mb-2 w-1/2' />
        <View className='h-3 bg-card2 mb-6 w-2/3' />
        <View className='h-12 bg-card2 w-full mb-3' />
        <View className='h-14 bg-card2 w-full mb-3' />
        <View className='h-24 bg-card2 mb-1 w-full' />
      </View>
    )}
  </View>
);

const Page: React.FC = () => {
  const isKid = useAtomValue(userAtom)?.Policy?.MaxParentalRating != null;
  return isKid && !Platform.isTV ? <KidItemPage /> : <ItemPage />;
};

const KidItemPage = () => {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useKidTitleQuery(id);
  useNavTimingStage("item", id, "content", !!query.data);
  useNavTimingStage("item", id, "full", !!query.data);
  if (query.data) return <KidItemContent item={query.data} />;

  return (
    <View className='flex-1 justify-center bg-stage'>
      {query.isError ? (
        <TitleDetailsFailed
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <LoadingLine active />
      )}
    </View>
  );
};

const ItemPage: React.FC = () => {
  const { id, offline } = useLocalSearchParams<{
    id: string;
    offline?: string;
  }>();
  const { t } = useTranslation();
  const isOffline = offline === "true";

  // One complete detail DTO supplies both the page and track defaults.
  // People remains a separate focused query; every Play still negotiates anew.
  const {
    data: item,
    isError,
    isLoading,
    status,
    fetchStatus,
    errorUpdateCount,
    refetch,
  } = useItemQuery(
    id,
    isOffline,
    Platform.isTV ? ALL_DETAIL_ITEM_FIELDS : DETAIL_ITEM_FIELDS,
  );

  // Phones, online: opened by a tap on a card, the page draws that card's
  // title, artwork and year until `item` arrives. `item` is only ever what
  // the server sent; the card goes to ItemContent beside it, never as it.
  const card = useTappedCard("item", id, !Platform.isTV && !isOffline);
  const preview = item ? undefined : card;
  const detailsFailed =
    !!preview &&
    titleDetailsState({
      details: item,
      status,
      fetchStatus,
      errorUpdateCount,
    }) === "failed";
  const retryDetails = useCallback(() => void refetch(), [refetch]);

  useNavTimingStage("item", id, "content", !!item || !!preview);
  useNavTimingStage("item", id, "full", !!item);

  // With a card showing, a failure is reported on the page, under the card's
  // title, with a way to try again (ItemContent). Without one, as before.
  if (isError && !preview)
    return (
      <View className='flex flex-col items-center justify-center h-screen w-screen bg-stage'>
        <Text variant='body' muted>
          {t("item_card.could_not_load_item")}
        </Text>
      </View>
    );

  return (
    <OfflineModeProvider isOffline={isOffline}>
      <View className='flex flex-1 relative'>
        {/* Always render ItemContent - it handles loading state internally on TV */}
        <ItemContent
          item={item}
          itemWithSources={item}
          isLoading={isLoading}
          preview={preview}
          detailsFailed={detailsFailed}
          onRetryDetails={retryDetails}
          retryingDetails={detailsFailed && fetchStatus === "fetching"}
        />

        {/* Skeleton overlay - mounted only when neither item nor preview is available */}
        {!item && !preview && <ItemSkeletonOverlay />}
      </View>
    </OfflineModeProvider>
  );
};

export default Page;
