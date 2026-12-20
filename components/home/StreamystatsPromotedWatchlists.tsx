import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { SectionHeader } from "@/components/common/SectionHeader";
import { HomeRowScrollView } from "@/components/home/HomeRowScrollView";
import { ItemCard, RAIL_GAP, railCardWidth } from "@/components/home/ItemCard";
import { RailSkeleton } from "@/components/home/RailSkeleton";
import { Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import useRouter from "@/hooks/useAppRouter";
import {
  useJellyfinServerId,
  watchlistItemIdsQueryKey,
  watchlistItemsQueryKey,
} from "@/hooks/useWatchlists";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useSetting } from "@/utils/atoms/settings";
import { phoneSignal } from "@/utils/query/phoneSignal";
import { createStreamystatsApi } from "@/utils/streamystats/api";
import type { StreamystatsWatchlist } from "@/utils/streamystats/types";
import { TouchableItemRouter } from "../common/TouchableItemRouter";
import { ItemCardText } from "../ItemCardText";

const CARD_WIDTH = railCardWidth("vertical");
const ITEM_WIDTH = CARD_WIDTH + RAIL_GAP;
const CARD_WRAPPER_STYLE = { width: CARD_WIDTH };
const ROW_INNER_STYLE = {
  paddingHorizontal: Sizes.gutter,
  flexDirection: "row" as const,
  gap: RAIL_GAP,
};

interface WatchlistSectionProps extends ViewProps {
  watchlist: StreamystatsWatchlist;
  jellyfinServerId: string;
}

const WatchlistSection: React.FC<WatchlistSectionProps> = ({
  watchlist,
  jellyfinServerId,
  ...props
}) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const router = useRouter();
  const { t } = useTranslation();

  const { data: items, isLoading } = useQuery({
    queryKey: watchlistItemsQueryKey(
      watchlist.id,
      jellyfinServerId,
      undefined,
      streamyStatsServerUrl,
    ),
    queryFn: async (context): Promise<BaseItemDto[]> => {
      if (!streamyStatsServerUrl || !api?.accessToken || !user?.Id) {
        return [];
      }

      const signal = phoneSignal(context, Platform.isTV);
      const streamystatsApi = createStreamystatsApi({
        serverUrl: streamyStatsServerUrl,
        jellyfinToken: api.accessToken,
      });

      const watchlistDetail = await streamystatsApi.getWatchlistItemIds(
        {
          watchlistId: watchlist.id,
          jellyfinServerId,
        },
        signal,
      );

      const itemIds = watchlistDetail.data?.items;
      if (itemIds) {
        queryClient.setQueryData(
          watchlistItemIdsQueryKey(
            watchlist.id,
            jellyfinServerId,
            streamyStatsServerUrl,
          ),
          itemIds,
        );
      }
      if (!itemIds?.length) {
        return [];
      }

      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          ids: itemIds,
          fields: ["PrimaryImageAspectRatio"],
          enableTotalRecordCount: false,
          imageTypeLimit: 1,
          enableImageTypes: ["Primary", "Backdrop"],
        },
        { signal },
      );

      return response.data.Items || [];
    },
    enabled:
      Boolean(streamyStatsServerUrl) &&
      Boolean(api?.accessToken) &&
      Boolean(user?.Id),
    staleTime: Freshness.catalog,
    refetchOnWindowFocus: false,
  });

  const snapOffsets = useMemo(() => {
    return items?.map((_, index) => index * ITEM_WIDTH) ?? [];
  }, [items]);

  const itemKeys = useMemo(
    () => items?.map((item) => item.Id ?? "") ?? [],
    [items],
  );

  const rowKey = useMemo(
    () => JSON.stringify(["promoted-watchlist", watchlist.id]),
    [watchlist.id],
  );

  const handleSeeAll = useCallback(() => {
    router.push({
      pathname: "/(auth)/(tabs)/(watchlists)/[watchlistId]",
      params: { watchlistId: watchlist.id.toString() },
    } as any);
  }, [router, watchlist.id]);

  if (!isLoading && (!items || items.length === 0)) return null;

  return (
    <View {...props}>
      <SectionHeader
        title={watchlist.name}
        actionLabel={t("common.seeAll", { defaultValue: "See all" })}
        actionDisabled={isLoading}
        onPressAction={handleSeeAll}
      />
      {isLoading ? (
        <RailSkeleton orientation='vertical' />
      ) : (
        <HomeRowScrollView
          rowKey={rowKey}
          itemKeys={itemKeys}
          showsHorizontalScrollIndicator={false}
          snapToOffsets={snapOffsets}
          decelerationRate='fast'
        >
          <View style={ROW_INNER_STYLE}>
            {items?.map((item) => (
              <TouchableItemRouter
                item={item}
                key={item.Id}
                style={CARD_WRAPPER_STYLE}
              >
                <ItemCard item={item} orientation='vertical' />
                <ItemCardText item={item} />
              </TouchableItemRouter>
            ))}
          </View>
        </HomeRowScrollView>
      )}
    </View>
  );
};

interface StreamystatsPromotedWatchlistsProps extends ViewProps {
  enabled?: boolean;
}

export const StreamystatsPromotedWatchlists: React.FC<
  StreamystatsPromotedWatchlistsProps
> = ({ enabled = true, ...props }) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const streamyStatsServerUrl = useSetting("streamyStatsServerUrl");
  const { t } = useTranslation();

  const streamyStatsEnabled = Boolean(streamyStatsServerUrl);
  const { jellyfinServerId } = useJellyfinServerId();

  const {
    data: watchlists,
    isLoading,
    isError,
  } = useQuery({
    queryKey: [
      "streamystats",
      "promotedWatchlists",
      jellyfinServerId,
      streamyStatsServerUrl,
    ],
    queryFn: async (context): Promise<StreamystatsWatchlist[]> => {
      if (!streamyStatsServerUrl || !api?.accessToken || !jellyfinServerId) {
        return [];
      }

      const streamystatsApi = createStreamystatsApi({
        serverUrl: streamyStatsServerUrl,
        jellyfinToken: api.accessToken,
      });

      const response = await streamystatsApi.getPromotedWatchlists(
        {
          jellyfinServerId,
          includePreview: false,
        },
        phoneSignal(context, Platform.isTV),
      );

      return response.data || [];
    },
    enabled:
      enabled &&
      streamyStatsEnabled &&
      Boolean(api?.accessToken) &&
      Boolean(jellyfinServerId) &&
      Boolean(user?.Id),
    staleTime: Freshness.catalog,
    refetchOnWindowFocus: false,
  });

  if (!streamyStatsEnabled) return null;
  if (isError) return null;
  if (!isLoading && (!watchlists || watchlists.length === 0)) return null;

  if (isLoading) {
    return (
      <View {...props}>
        <SectionHeader title={t("watchlists.title")} />
        <RailSkeleton orientation='vertical' />
      </View>
    );
  }

  return (
    <>
      {watchlists?.map((watchlist) => (
        <WatchlistSection
          key={watchlist.id}
          watchlist={watchlist}
          jellyfinServerId={jellyfinServerId!}
          {...props}
        />
      ))}
    </>
  );
};
