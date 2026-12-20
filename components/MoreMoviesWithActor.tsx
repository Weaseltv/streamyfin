import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import type React from "react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { HorizontalScroll } from "@/components/common/HorizontalScroll";
import { SectionHeader } from "@/components/common/SectionHeader";
import { TouchableItemRouter } from "@/components/common/TouchableItemRouter";
import { ItemCard } from "@/components/home/ItemCard";
import { ItemCardText } from "@/components/ItemCardText";
import { typeAccent } from "@/constants/Colors";
import { Freshness } from "@/constants/queryFreshness";
import { POSTER_CAROUSEL_HEIGHT } from "@/constants/Values";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";

interface Props extends ViewProps {
  actorId: string;
  actorName?: string | null;
  currentItem: BaseItemDto;
  /** False holds the request; the row draws its placeholder meanwhile. */
  enabled?: boolean;
}

const CARD_STYLE = { width: 110 } as const;
const keyExtractor = (item: BaseItemDto, idx: number) => item.Id ?? String(idx);

export const MoreMoviesWithActor: React.FC<Props> = ({
  actorId,
  actorName,
  currentItem,
  enabled = true,
  ...props
}) => {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const { t } = useTranslation();

  // Pending, not loading: a held request has nothing to show yet either
  const { data: items, isPending } = useQuery({
    queryKey: ["actor", "movies", actorId, currentItem.Id, user?.Id],
    queryFn: async ({ signal }) => {
      if (!api || !user?.Id) return [];
      const excludeItemIds = [currentItem.SeriesId, currentItem.Id].filter(
        (id): id is string => Boolean(id),
      );
      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          personIds: [actorId],
          limit: 20,
          sortOrder: ["Descending"],
          includeItemTypes: ["Movie", "Series"],
          recursive: true,
          fields: ["ParentId", "PrimaryImageAspectRatio"],
          sortBy: ["PremiereDate"],
          collapseBoxSetItems: false,
          excludeItemIds,
          ...(!Platform.isTV
            ? {
                imageTypeLimit: 1,
                enableImageTypes: ["Primary", "Backdrop"],
                enableTotalRecordCount: false,
              }
            : {}),
        },
        { signal },
      );

      // O(N) dedupe by item ID
      const seen = new Set<string>();
      const uniqueItems: BaseItemDto[] = [];
      for (const item of response.data.Items ?? []) {
        if (!item.Id || seen.has(item.Id)) continue;
        seen.add(item.Id);
        uniqueItems.push(item);
      }

      return uniqueItems;
    },
    enabled: !!api && !!user?.Id && !!actorId && enabled,
    staleTime: Freshness.catalog,
  });

  const renderItem = useCallback(
    (item: BaseItemDto, idx: number) => (
      <TouchableItemRouter key={item.Id ?? idx} item={item} style={CARD_STYLE}>
        <View>
          <ItemCard item={item} orientation='vertical' />
          <ItemCardText item={item} />
        </View>
      </TouchableItemRouter>
    ),
    [],
  );

  if (items?.length === 0) return null;

  return (
    <View {...props}>
      <SectionHeader
        title={t("item_card.more_with", { name: actorName ?? "" })}
        accent={typeAccent(currentItem)}
        count={isPending ? undefined : items?.length}
      />
      <HorizontalScroll
        data={items}
        keyExtractor={keyExtractor}
        loading={isPending}
        height={POSTER_CAROUSEL_HEIGHT}
        renderItem={renderItem}
      />
    </View>
  );
};
