import { ItemFields } from "@jellyfin/sdk/lib/generated-client/models";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { Platform } from "react-native";
import { Freshness } from "@/constants/queryFreshness";
import { useDownloadActions } from "@/providers/DownloadProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { phoneSignal } from "@/utils/query/phoneSignal";
import {
  ALL_DETAIL_ITEM_FIELDS,
  DETAIL_ITEM_FIELDS,
  fetchItemDetail,
  itemDetailQueryKey,
} from "@/utils/query/reusableItemMetadata";

export {
  ALL_DETAIL_ITEM_FIELDS,
  DETAIL_ITEM_FIELDS,
  fetchItemDetail,
  itemDetailQueryKey,
};

// Helper to exclude specific fields
export const excludeFields = (fieldsToExclude: ItemFields[]) => {
  return Object.values(ItemFields).filter(
    (field) => !fieldsToExclude.includes(field),
  );
};

type ExtraQueryOptions = {
  gcTime?: number;
  staleTime?: number;
  accountScope?: string | null;
};

export const useItemQuery = (
  itemId: string | undefined,
  isOffline?: boolean,
  fields?: ItemFields[],
  excludeFields?: ItemFields[],
  queryOptions?: ExtraQueryOptions,
) => {
  const [api] = useAtom(apiAtom);
  const [user] = useAtom(userAtom);
  const { getDownloadedItemById } = useDownloadActions();

  // Calculate final fields: use excludeFields if provided, otherwise use fields
  const finalFields = excludeFields
    ? Object.values(ItemFields).filter(
        (field) => !excludeFields.includes(field),
      )
    : fields;

  const { accountScope, ...options } = queryOptions ?? {};
  return useQuery({
    queryKey: itemDetailQueryKey(itemId, finalFields, accountScope),
    queryFn: async (context) => {
      if (!itemId) throw new Error("Item ID is required");

      if (isOffline) {
        return getDownloadedItemById(itemId)?.item;
      }

      if (!api || !user?.Id) return null;

      return fetchItemDetail(
        api,
        user.Id,
        itemId,
        // Leaving the page before the title arrives cancels the request
        phoneSignal(context, Platform.isTV),
        finalFields ?? null,
        Platform.isTV,
      );
    },
    enabled: !!itemId,
    staleTime: isOffline ? Infinity : Freshness.detail,
    refetchInterval: !isOffline && Platform.isTV ? 60 * 1000 : undefined,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    networkMode: isOffline ? "always" : "offlineFirst",
    ...options,
  });
};
